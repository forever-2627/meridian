import { require_ } from '../engine/core/errors.js';
import { latLng, type LatLng } from '../engine/geodesy/types.js';
import { Viewport } from '../engine/viewport/camera.js';
import {
  positionToWorld,
  shortestWorldDeltaX,
  worldToPosition,
  wrapWorldX,
} from '../engine/viewport/world.js';

/**
 * Moving the camera over time.
 *
 * Also arithmetic and no timers: a flight is a function from a fraction of the
 * way through to a viewport, and whatever drives it — a frame callback, a test,
 * a scrubber — decides what the fraction is. That keeps the awkward part, which
 * is what a camera *between* two states means, out of the component.
 */

/** Ease in and out, the shape a camera move should have. */
export function easeInOut(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped < 0.5 ? 2 * clamped * clamped : 1 - (-2 * clamped + 2) ** 2 / 2;
}

/** No easing at all, for a move that should feel mechanical. */
export function linear(t: number): number {
  return Math.min(1, Math.max(0, t));
}

/**
 * The signed turn from one bearing to another, taking the shorter way.
 *
 * Ten degrees to three hundred and fifty is twenty degrees anticlockwise, not
 * three hundred and forty clockwise. Exactly opposite bearings turn clockwise,
 * arbitrarily but consistently, since a camera that picked its own direction
 * there would spin the other way on the next frame.
 */
export function shortestTurn(from: number, to: number): number {
  const folded = (((to - from + 180) % 360) + 360) % 360;
  return folded === 0 ? 180 : folded - 180;
}

/**
 * A position a fraction of the way between two, taken in world pixels.
 *
 * At the zoom the camera will be at, not at either end's zoom, because that is
 * the scale the move is seen at. Interpolating longitude directly sends a
 * flight from Tokyo to San Francisco the long way across Asia and Europe.
 */
export function betweenPositions(from: LatLng, to: LatLng, t: number, zoom: number): LatLng {
  const a = positionToWorld(from, zoom);
  const b = positionToWorld(to, zoom);
  const dx = shortestWorldDeltaX(a.x, b.x, zoom);
  return worldToPosition({ x: wrapWorldX(a.x + dx * t, zoom), y: a.y + (b.y - a.y) * t }, zoom);
}

/**
 * A camera a fraction of the way from one viewport to another.
 *
 * Zoom is interpolated on its own scale, which is already logarithmic, so a
 * flight from three to fifteen spends as long crossing each level. Bearing takes
 * the shorter turn: a move from ten degrees to three hundred and fifty is
 * twenty degrees anticlockwise and not three hundred and forty clockwise.
 *
 * The size comes from the end, since the display it lands in is the display it
 * has to fit; a flight that resized as it went would flicker.
 */
export function betweenViewports(from: Viewport, to: Viewport, t: number): Viewport {
  require_(Number.isFinite(t), 'MALFORMED_INPUT', 'a fraction must be finite', { t });
  const clamped = Math.min(1, Math.max(0, t));
  const zoom = from.zoom + (to.zoom - from.zoom) * clamped;
  const centre = betweenPositions(from.centre, to.centre, clamped, zoom);
  return to.with({
    centre,
    zoom,
    bearing: from.bearing + shortestTurn(from.bearing, to.bearing) * clamped,
  });
}

/** A camera move that has been set up and not yet played. */
export interface Flight {
  readonly from: Viewport;
  readonly to: Viewport;
  readonly durationMs: number;
  /** The camera at a moment, measured in milliseconds from the start. */
  at(elapsedMs: number): Viewport;
  /** Whether that moment is past the end. */
  done(elapsedMs: number): boolean;
}

/** How a flight is shaped. */
export interface FlightOptions {
  readonly durationMs?: number;
  readonly ease?: (t: number) => number;
}

const DEFAULT_FLIGHT_MS = 600;

/**
 * Plan a move from one camera to another.
 *
 * A flight of no duration is not an error: it is the answer to "go there now",
 * and refusing it would make every caller special-case the instant move.
 */
export function planFlight(from: Viewport, to: Viewport, options: FlightOptions = {}): Flight {
  const durationMs = options.durationMs ?? DEFAULT_FLIGHT_MS;
  require_(
    Number.isFinite(durationMs) && durationMs >= 0,
    'MALFORMED_INPUT',
    'a flight cannot last a negative time',
    { durationMs },
  );
  const ease = options.ease ?? easeInOut;
  return {
    from,
    to,
    durationMs,
    at(elapsedMs: number): Viewport {
      if (durationMs === 0) return to;
      return betweenViewports(from, to, ease(elapsedMs / durationMs));
    },
    done(elapsedMs: number): boolean {
      return elapsedMs >= durationMs;
    },
  };
}

/**
 * How long a move should take, from how far it goes.
 *
 * A pan of half a screen and a flight across the world should not take the same
 * time. The distance is measured in screen widths at the departing zoom, plus
 * the zoom levels crossed, and the result is clamped: a viewer that takes four
 * seconds to move is one the user has stopped waiting for.
 */
export function suggestedDuration(from: Viewport, to: Viewport, perScreenMs = 400): number {
  const a = positionToWorld(from.centre, from.zoom);
  const b = positionToWorld(to.centre, from.zoom);
  const screens = Math.hypot(shortestWorldDeltaX(a.x, b.x, from.zoom), b.y - a.y) / from.width;
  const levels = Math.abs(to.zoom - from.zoom);
  return Math.min(2000, Math.max(150, (screens + levels / 4) * perScreenMs));
}

/** A camera looking at a position without changing anything else. */
export function lookingAt(viewport: Viewport, lon: number, lat: number): Viewport {
  return viewport.panTo(latLng(lon, lat));
}
