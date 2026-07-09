import { require_ } from '../engine/core/errors.js';
import { screenPoint, Viewport, type ScreenPoint } from '../engine/viewport/camera.js';

/**
 * Gestures as arithmetic.
 *
 * Nothing here touches an event, an element or a timer. A drag is a pair of
 * screen points and a viewport; a pinch is two pairs. Keeping it that way is
 * what lets the awkward parts — the anchor a zoom turns about, the direction a
 * rotation goes round, the point a pinch keeps still — be tested without a
 * browser, and it leaves the component with nothing to get wrong but the
 * plumbing.
 */

/** A pointer the surface is currently tracking. */
export interface PointerTrack {
  readonly id: number;
  readonly at: ScreenPoint;
}

/** What a surface is in the middle of doing. */
export interface GestureState {
  readonly pointers: readonly PointerTrack[];
  /** The viewport the gesture started from, so a drag is never cumulative. */
  readonly start: Viewport | null;
  /** Where the pointers were when it started. */
  readonly startPointers: readonly PointerTrack[];
}

/** Nothing in progress. */
export const IDLE: GestureState = Object.freeze({
  pointers: [],
  start: null,
  startPointers: [],
});

function withoutPointer(pointers: readonly PointerTrack[], id: number): PointerTrack[] {
  return pointers.filter((pointer) => pointer.id !== id);
}

/**
 * Begin tracking a pointer.
 *
 * The viewport is captured here and every move is measured against it. A drag
 * applied a step at a time accumulates the rounding of every intermediate move,
 * which shows up as the map creeping when a finger is held still and the
 * browser keeps delivering events.
 */
export function pointerDown(
  state: GestureState,
  viewport: Viewport,
  pointer: PointerTrack,
): GestureState {
  const pointers = [...withoutPointer(state.pointers, pointer.id), pointer];
  return { pointers, start: viewport, startPointers: pointers };
}

/** Stop tracking a pointer, and re-anchor whatever is left. */
export function pointerUp(state: GestureState, viewport: Viewport, id: number): GestureState {
  const pointers = withoutPointer(state.pointers, id);
  if (pointers.length === 0) return IDLE;
  // Lifting one finger of a pinch turns it into a drag, and the drag has to
  // start from where things are now rather than from where the pinch began.
  return { pointers, start: viewport, startPointers: pointers };
}

/** Where a pointer was when the gesture started, if it was there at all. */
function startedAt(state: GestureState, id: number): ScreenPoint | null {
  const found = state.startPointers.find((pointer) => pointer.id === id);
  return found === undefined ? null : found.at;
}

/** The midpoint of two screen points. */
export function midpoint(a: ScreenPoint, b: ScreenPoint): ScreenPoint {
  return screenPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
}

/** How far apart two screen points are. */
export function spread(a: ScreenPoint, b: ScreenPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** The angle of the line between two screen points, in degrees clockwise. */
export function twist(a: ScreenPoint, b: ScreenPoint): number {
  return (Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI;
}

/**
 * Move the map so the ground under the first pointer stays under it.
 *
 * Expressed as a shift of the centre by the screen delta rather than as an
 * unproject of the new position, so it behaves the same at every latitude. A
 * drag written as "put the grabbed position under the cursor" slows down near
 * the poles, because a screen pixel there is a smaller step in longitude.
 */
export function dragTo(state: GestureState, moved: PointerTrack): Viewport | null {
  if (state.start === null || state.pointers.length !== 1) return null;
  const from = startedAt(state, moved.id);
  if (from === null) return null;
  return state.start.panBy(from.x - moved.at.x, from.y - moved.at.y);
}

/** How a pinch is allowed to change the camera. */
export interface PinchOptions {
  /** Whether a two-finger twist turns the map. Off by default: it is easy to do by accident. */
  readonly rotate?: boolean;
}

/**
 * Scale, turn and shift the map from two pointers moving together.
 *
 * The zoom is the log of the ratio of the two spreads, because zoom counts
 * doublings: fingers moving twice as far apart is one level whatever the level
 * was. The anchor is the midpoint of the two fingers *now*, so the ground
 * between them stays between them even as they slide across the screen.
 */
export function pinchTo(
  state: GestureState,
  moved: readonly PointerTrack[],
  options: PinchOptions = {},
): Viewport | null {
  if (state.start === null || moved.length !== 2) return null;
  const [first, second] = moved as [PointerTrack, PointerTrack];
  const fromFirst = startedAt(state, first.id);
  const fromSecond = startedAt(state, second.id);
  if (fromFirst === null || fromSecond === null) return null;

  const before = spread(fromFirst, fromSecond);
  const after = spread(first.at, second.at);
  if (before === 0 || after === 0) return null;

  const anchor = midpoint(first.at, second.at);
  const zoom = state.start.zoom + Math.log2(after / before);
  let next = state.start.zoomAround(anchor, zoom);
  if (options.rotate === true) {
    const turn = twist(first.at, second.at) - twist(fromFirst, fromSecond);
    next = next.rotateAround(anchor, next.bearing + turn);
  }
  // The fingers may have travelled as well as spread, and the zoom anchor only
  // holds the ground under where they are now. Shifting by how far the midpoint
  // itself moved is the rest of the gesture.
  const startAnchor = midpoint(fromFirst, fromSecond);
  return next.panBy(startAnchor.x - anchor.x, startAnchor.y - anchor.y);
}

/** How a wheel is read. */
export interface WheelOptions {
  /** Zoom levels per notch of the wheel. */
  readonly step?: number;
  /** Whether a trackpad's fine-grained deltas are scaled down. */
  readonly fine?: boolean;
}

const DEFAULT_WHEEL_STEP = 0.5;

/**
 * Zoom about the cursor from a wheel delta.
 *
 * Wheel deltas are not comparable between devices: a mouse notch arrives as a
 * large jump and a trackpad as a stream of small ones. Both are turned into a
 * number of levels here and clamped to a level per event, so a device that
 * reports in pixels cannot fling the map across five zooms in one gesture.
 */
export function wheelZoom(
  viewport: Viewport,
  anchor: ScreenPoint,
  delta: number,
  options: WheelOptions = {},
): Viewport {
  require_(Number.isFinite(delta), 'MALFORMED_INPUT', 'a wheel delta must be finite', { delta });
  const step = options.step ?? DEFAULT_WHEEL_STEP;
  const scaled = options.fine === true ? delta / 100 : Math.sign(delta);
  const levels = Math.max(-1, Math.min(1, -scaled * step));
  if (levels === 0) return viewport;
  return viewport.zoomAround(anchor, viewport.zoom + levels);
}

/** Which way a key moves the map. */
const KEY_STEPS: Readonly<Record<string, readonly [number, number]>> = Object.freeze({
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
});

/**
 * Pan by a key press, a fixed number of pixels at a time.
 *
 * In pixels rather than in degrees, so the map moves the same distance across
 * the screen wherever it is: a key that moved a tenth of a degree would crawl at
 * zoom eighteen and jump a country at zoom two.
 */
export function keyPan(viewport: Viewport, key: string, pixels = 80): Viewport | null {
  const step = KEY_STEPS[key];
  if (step === undefined) return null;
  require_(
    Number.isFinite(pixels) && pixels > 0,
    'MALFORMED_INPUT',
    'a pan step must be positive',
    {
      pixels,
    },
  );
  return viewport.panBy(step[0] * pixels, step[1] * pixels);
}

/** Zoom by a key press, about the middle of the display. */
export function keyZoom(viewport: Viewport, key: string, step = 1): Viewport | null {
  if (key === '+' || key === '=') return viewport.zoomTo(viewport.zoom + step);
  if (key === '-' || key === '_') return viewport.zoomTo(viewport.zoom - step);
  return null;
}

/**
 * A double click zooms in about the point clicked, and with a modifier, out.
 *
 * Out rather than back to where it was: a double click is not an undo, and
 * treating it as one leaves the map somewhere the user did not put it.
 */
export function doubleClickZoom(
  viewport: Viewport,
  anchor: ScreenPoint,
  outward = false,
): Viewport {
  return viewport.zoomAround(anchor, viewport.zoom + (outward ? -1 : 1));
}
