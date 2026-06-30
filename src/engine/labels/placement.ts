import { require_ } from '../core/errors.js';
import { toDegrees, toRadians } from '../core/units.js';
import { polylineLength, pointAlongPolyline } from '../geometry/segment.js';
import { boxCentre, type PlaneBox } from '../geometry/polygon.js';
import { angleBetween, subtract, rotateAround, vec2, type Vec2 } from '../geometry/vector.js';
import { ANCHORS, boxForAnchor, type Anchor } from './anchor.js';
import {
  CollisionIndex,
  DEFAULT_CELL_SIZE,
  boundsOfOriented,
  orientedBox,
  padOriented,
  type OrientedBox,
} from './collision.js';

/** A label asking to be drawn. */
export interface LabelRequest {
  readonly id: string;
  /** Where the label is pinned, in screen pixels. */
  readonly position: Vec2;
  readonly width: number;
  readonly height: number;
  /** Higher goes first. Default 0. */
  readonly priority?: number;
  /** Anchors to try, most wanted first. Default: every anchor. */
  readonly anchors?: readonly Anchor[];
  /** Added in screen axes after the anchor. Default none. */
  readonly offset?: Vec2;
  /** Clearance around this label. Default 0. */
  readonly padding?: number;
  /** Degrees clockwise on screen. Default 0. */
  readonly angle?: number;
}

/** A label that got a place. */
export interface PlacedLabel {
  readonly id: string;
  readonly anchor: Anchor;
  readonly box: OrientedBox;
  readonly bounds: PlaneBox;
}

export interface PlacementOptions {
  readonly cellSize?: number;
  /** Labels not wholly inside this box are dropped. Default: no limit. */
  readonly within?: PlaneBox;
}

export interface PlacementResult {
  readonly placed: readonly PlacedLabel[];
  /** The ids that found no free anchor, in the order they were tried. */
  readonly dropped: readonly string[];
}

function checkRequest(request: LabelRequest): void {
  require_(
    Number.isFinite(request.width) &&
      Number.isFinite(request.height) &&
      request.width >= 0 &&
      request.height >= 0,
    'MALFORMED_INPUT',
    'a label size must be finite and not negative',
    { id: request.id, width: request.width, height: request.height },
  );
  require_(
    Number.isFinite(request.position.x) && Number.isFinite(request.position.y),
    'MALFORMED_INPUT',
    'a label position must be finite',
    { id: request.id },
  );
  const priority = request.priority ?? 0;
  require_(Number.isFinite(priority), 'MALFORMED_INPUT', 'a priority must be finite', {
    id: request.id,
    priority,
  });
  require_(
    (request.anchors ?? ANCHORS).length > 0,
    'MALFORMED_INPUT',
    'a label needs at least one anchor to try',
    { id: request.id },
  );
}

/** The box a label would occupy at one of its anchors. */
export function boxForRequest(request: LabelRequest, anchor: Anchor): OrientedBox {
  const upright = boxForAnchor(
    request.position,
    request.width,
    request.height,
    anchor,
    request.offset,
  );
  const angle = request.angle ?? 0;
  const centre = boxCentre(upright);
  // A turned label pivots about the position it is pinned to, not about its own
  // middle: pivoting about the middle would slide the label off its marker as
  // the map turns, by an amount that grows with the length of the text.
  const turned = angle === 0 ? centre : rotateAround(centre, request.position, toRadians(angle));
  return orientedBox(turned, request.width, request.height, angle);
}

function fitsWithin(box: OrientedBox, within: PlaneBox | undefined): boolean {
  if (within === undefined) return true;
  const bounds = boundsOfOriented(box);
  return (
    bounds.minX >= within.minX &&
    bounds.minY >= within.minY &&
    bounds.maxX <= within.maxX &&
    bounds.maxY <= within.maxY
  );
}

/**
 * Place as many labels as will fit without overlapping.
 *
 * Descending priority, ties broken by the order the requests were given, and for
 * each one the first anchor that is free. Greedy is beatable — a low-priority
 * label can be blocked by a high-priority one that had a second choice going
 * spare — but the answer is stable, and stability is what stops a label
 * flickering between two positions while the map is standing still.
 */
export function placeLabels(
  requests: readonly LabelRequest[],
  options: PlacementOptions = {},
): PlacementResult {
  for (const request of requests) checkRequest(request);
  const index = new CollisionIndex(options.cellSize ?? DEFAULT_CELL_SIZE);
  const order = requests
    .map((request, position) => ({ request, position }))
    .sort(
      (a, b) => (b.request.priority ?? 0) - (a.request.priority ?? 0) || a.position - b.position,
    );

  const placed: PlacedLabel[] = [];
  const dropped: string[] = [];
  for (const { request } of order) {
    const anchors = request.anchors ?? ANCHORS;
    let landed: PlacedLabel | undefined;
    for (const anchor of anchors) {
      const box = boxForRequest(request, anchor);
      if (!fitsWithin(box, options.within)) continue;
      const guarded = padOriented(box, request.padding ?? 0);
      if (index.collides(guarded)) continue;
      index.insert(request.id, guarded);
      landed = { id: request.id, anchor, box, bounds: boundsOfOriented(box) };
      break;
    }
    if (landed === undefined) dropped.push(request.id);
    else placed.push(landed);
  }
  return { placed, dropped };
}

/** Where along a line a label goes, and which way it faces. */
export interface LinePlacement {
  readonly position: Vec2;
  /** Degrees clockwise on screen, folded so text never reads upside down. */
  readonly angle: number;
  /** Distance along the line to the start of the span the text covers. */
  readonly start: number;
  /** The total turn over that span, in degrees. Zero on a straight run. */
  readonly curvature: number;
}

export interface LineLabelOptions {
  /** Distance between candidate positions. Default: an eighth of the text width. */
  readonly step?: number;
}

/**
 * The straightest place along a polyline for a label of a given width.
 *
 * Candidates are stepped along the line and scored by the total turn over the
 * span the text would cover; least turn wins, and ties go to the candidate
 * nearest the middle of the line. A span running off the end is not a candidate,
 * so a line shorter than the text has none at all and gets `null` — a label
 * hanging off the end of its road is worse than no label.
 */
export function placeAlongLine(
  points: readonly Vec2[],
  textWidth: number,
  options: LineLabelOptions = {},
): LinePlacement | null {
  require_(points.length >= 2, 'EMPTY_GEOMETRY', 'a line label needs at least two points', {
    points: points.length,
  });
  require_(
    Number.isFinite(textWidth) && textWidth > 0,
    'MALFORMED_INPUT',
    'a text width must be positive',
    { textWidth },
  );
  const total = polylineLength(points);
  if (total < textWidth) return null;

  const step = options.step ?? textWidth / 8;
  require_(Number.isFinite(step) && step > 0, 'MALFORMED_INPUT', 'a step must be positive', {
    step,
  });

  const middle = (total - textWidth) / 2;
  let best: LinePlacement | null = null;
  let bestScore = Infinity;
  let bestDistanceToMiddle = Infinity;

  for (let start = 0; start <= total - textWidth + 1e-9; start += step) {
    const from = pointAlongPolyline(points, start);
    const to = pointAlongPolyline(points, start + textWidth);
    const score = turnOver(points, start, start + textWidth);
    const offCentre = Math.abs(start - middle);
    if (
      score < bestScore - 1e-12 ||
      (score < bestScore + 1e-12 && offCentre < bestDistanceToMiddle)
    ) {
      const direction = subtract(to, from);
      // Folded so the text is never upside down. A span heading west is drawn
      // the other way and the anchor flips with it.
      const raw = toDegrees(Math.atan2(direction.y, direction.x));
      const angle = raw > 90 || raw <= -90 ? raw + 180 : raw;
      best = {
        position: pointAlongPolyline(points, start + textWidth / 2),
        angle: angle > 180 ? angle - 360 : angle,
        start,
        curvature: score,
      };
      bestScore = score;
      bestDistanceToMiddle = offCentre;
    }
  }
  return best;
}

/** The total turn, in degrees, at every vertex strictly inside a span of a polyline. */
function turnOver(points: readonly Vec2[], from: number, to: number): number {
  let travelled = 0;
  let total = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const previous = points[i - 1];
    const here = points[i];
    const next = points[i + 1];
    if (previous === undefined || here === undefined || next === undefined) continue;
    travelled += Math.hypot(here.x - previous.x, here.y - previous.y);
    if (travelled <= from || travelled >= to) continue;
    total += toDegrees(angleBetween(subtract(here, previous), subtract(next, here)));
  }
  return total;
}

/** The upright box a placed label occupies, for a caller that only needs its extent. */
export function extentOf(label: PlacedLabel): PlaneBox {
  return label.bounds;
}

/** A request built from a measured text box, which is the usual way to make one. */
export function labelRequest(
  id: string,
  position: Vec2,
  size: { readonly width: number; readonly height: number },
  extra: Omit<LabelRequest, 'id' | 'position' | 'width' | 'height'> = {},
): LabelRequest {
  return { id, position, width: size.width, height: size.height, ...extra };
}

/** A position offset in screen axes, for callers that would rather not build a vector. */
export function screenOffset(x: number, y: number): Vec2 {
  return vec2(x, y);
}
