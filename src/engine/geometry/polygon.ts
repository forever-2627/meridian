import { require_ } from '../core/errors.js';
import {
  closestPointOnSegment,
  segment,
  segmentContainsPoint,
  segmentIntersection,
  type Segment,
} from './segment.js';
import { COLLINEAR_EPSILON, sameVec, vec2, type Vec2 } from './vector.js';

/**
 * A closed loop, stored **open**: the first point is not repeated at the end.
 *
 * Storing rings open removes a whole class of question from every consumer —
 * whether a length is the vertex count or one more than it, whether the last
 * edge has to be added by hand — at the cost of one normalisation step where
 * the data arrives.
 */
export type Ring = readonly Vec2[];

/** An outer ring with any number of holes inside it. */
export interface Polygon {
  readonly outer: Ring;
  readonly holes: readonly Ring[];
}

/** An axis-aligned box in the plane. Both bounds are inclusive. */
export interface PlaneBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export function polygon(outer: Ring, holes: readonly Ring[] = []): Polygon {
  return Object.freeze({ outer, holes: Object.freeze([...holes]) });
}

export function planeBox(minX: number, minY: number, maxX: number, maxY: number): PlaneBox {
  require_(
    Number.isFinite(minX) &&
      Number.isFinite(minY) &&
      Number.isFinite(maxX) &&
      Number.isFinite(maxY),
    'MALFORMED_INPUT',
    'box bounds must be finite',
    { minX, minY, maxX, maxY },
  );
  require_(
    minX <= maxX && minY <= maxY,
    'INVALID_BOUNDS',
    'box minima must not exceed its maxima',
    {
      minX,
      minY,
      maxX,
      maxY,
    },
  );
  return Object.freeze({ minX, minY, maxX, maxY });
}

/** Drop a repeated closing point, if there is one. Anything else passes through. */
export function openRing(ring: Ring): Ring {
  if (ring.length >= 2 && sameVec(ring[0] as Vec2, ring[ring.length - 1] as Vec2)) {
    return ring.slice(0, -1);
  }
  return ring;
}

/** Repeat the first point at the end, for a consumer that wants a closed loop. */
export function closeRing(ring: Ring): Ring {
  if (ring.length === 0) return ring;
  const open = openRing(ring);
  return [...open, open[0] as Vec2];
}

/** The edges of a ring, including the closing edge from the last point to the first. */
export function ringEdges(ring: Ring): Segment[] {
  const open = openRing(ring);
  if (open.length < 2) return [];
  const edges: Segment[] = [];
  for (let i = 0; i < open.length; i += 1) {
    edges.push(segment(open[i] as Vec2, open[(i + 1) % open.length] as Vec2));
  }
  return edges;
}

/**
 * The shoelace sum, halved. Positive for a counter-clockwise ring in a plane
 * whose y axis increases northward, which is the convention an outer ring
 * follows here; a hole is the other sign.
 */
export function signedRingArea(ring: Ring): number {
  const open = openRing(ring);
  if (open.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < open.length; i += 1) {
    const a = open[i] as Vec2;
    const b = open[(i + 1) % open.length] as Vec2;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function ringArea(ring: Ring): number {
  return Math.abs(signedRingArea(ring));
}

/** `true` when the ring winds clockwise, which is this package's hole convention. */
export function ringIsClockwise(ring: Ring): boolean {
  return signedRingArea(ring) < 0;
}

/** Return the ring wound the way asked for, reversing it only if it is not already. */
export function ensureWinding(ring: Ring, clockwise: boolean): Ring {
  const open = openRing(ring);
  if (open.length < 3) return open;
  return ringIsClockwise(open) === clockwise ? open : [...open].reverse();
}

export function ringPerimeter(ring: Ring): number {
  let total = 0;
  for (const edge of ringEdges(ring)) {
    total += Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y);
  }
  return total;
}

/**
 * The area-weighted centroid.
 *
 * A ring with no area has no area-weighted centroid — the formula divides by
 * the signed area — so the arithmetic mean of the vertices is returned instead.
 * That is the limit of the correct answer as the area vanishes rather than a
 * patch over the division, which is why it is not an error.
 */
export function ringCentroid(ring: Ring): Vec2 {
  const open = openRing(ring);
  require_(open.length > 0, 'EMPTY_GEOMETRY', 'a ring needs at least one point');
  const area = signedRingArea(open);
  if (Math.abs(area) <= COLLINEAR_EPSILON) {
    let sx = 0;
    let sy = 0;
    for (const point of open) {
      sx += point.x;
      sy += point.y;
    }
    return vec2(sx / open.length, sy / open.length);
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < open.length; i += 1) {
    const a = open[i] as Vec2;
    const b = open[(i + 1) % open.length] as Vec2;
    const factor = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * factor;
    cy += (a.y + b.y) * factor;
  }
  return vec2(cx / (6 * area), cy / (6 * area));
}

/** `true` when a point lies on any edge of the ring. */
export function pointOnRing(ring: Ring, point: Vec2): boolean {
  for (const edge of ringEdges(ring)) {
    if (segmentContainsPoint(edge, point)) return true;
  }
  return false;
}

/**
 * The crossing-number test: cast a ray in the `+x` direction and count the
 * edges it passes through, counting each edge only for the half-open span of
 * `y` it covers so that a ray through a vertex is not counted twice.
 *
 * A point exactly on an edge is inside. That is checked first and exactly,
 * rather than being left to the parity, which is undefined on the boundary.
 */
export function pointInRing(ring: Ring, point: Vec2): boolean {
  const open = openRing(ring);
  if (open.length < 3) return false;
  if (pointOnRing(open, point)) return true;
  let inside = false;
  for (let i = 0; i < open.length; i += 1) {
    const a = open[i] as Vec2;
    const b = open[(i + 1) % open.length] as Vec2;
    if (a.y > point.y === b.y > point.y) continue;
    const crossingX = a.x + ((point.y - a.y) / (b.y - a.y)) * (b.x - a.x);
    if (crossingX > point.x) inside = !inside;
  }
  return inside;
}

/** Inside the outer ring and inside none of the holes. */
export function pointInPolygon(shape: Polygon, point: Vec2): boolean {
  if (!pointInRing(shape.outer, point)) return false;
  for (const hole of shape.holes) {
    // A point on a hole's edge is on the polygon's boundary, so it stays in.
    if (pointInRing(hole, point) && !pointOnRing(hole, point)) return false;
  }
  return true;
}

/** Outer area less the area of every hole, never below zero. */
export function polygonArea(shape: Polygon): number {
  let area = ringArea(shape.outer);
  for (const hole of shape.holes) area -= ringArea(hole);
  return Math.max(0, area);
}

export function polygonPerimeter(shape: Polygon): number {
  let total = ringPerimeter(shape.outer);
  for (const hole of shape.holes) total += ringPerimeter(hole);
  return total;
}

/** The area-weighted centroid of the outer ring with the holes subtracted. */
export function polygonCentroid(shape: Polygon): Vec2 {
  const outerArea = ringArea(shape.outer);
  const outerCentroid = ringCentroid(shape.outer);
  let weight = outerArea;
  let cx = outerCentroid.x * outerArea;
  let cy = outerCentroid.y * outerArea;
  for (const hole of shape.holes) {
    const holeArea = ringArea(hole);
    if (holeArea === 0) continue;
    const holeCentroid = ringCentroid(hole);
    weight -= holeArea;
    cx -= holeCentroid.x * holeArea;
    cy -= holeCentroid.y * holeArea;
  }
  if (Math.abs(weight) <= COLLINEAR_EPSILON) return outerCentroid;
  return vec2(cx / weight, cy / weight);
}

/** The shortest distance from a point to the ring's boundary. */
export function distanceToRing(ring: Ring, point: Vec2): number {
  let best = Infinity;
  for (const edge of ringEdges(ring)) {
    const d = closestPointOnSegment(edge, point).distance;
    if (d < best) best = d;
  }
  return best === Infinity ? 0 : best;
}

/**
 * Signed distance to the polygon: negative inside, positive outside, and the
 * distance to the nearest boundary either way.
 */
export function signedDistanceToPolygon(shape: Polygon, point: Vec2): number {
  let best = distanceToRing(shape.outer, point);
  for (const hole of shape.holes) {
    best = Math.min(best, distanceToRing(hole, point));
  }
  return pointInPolygon(shape, point) ? -best : best;
}

/** The smallest axis-aligned box containing every point. */
export function boxOfPoints(points: readonly Vec2[]): PlaneBox {
  require_(points.length > 0, 'EMPTY_GEOMETRY', 'a box needs at least one point');
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return planeBox(minX, minY, maxX, maxY);
}

export function boxOfPolygon(shape: Polygon): PlaneBox {
  return boxOfPoints(openRing(shape.outer));
}

export function boxContainsPoint(box: PlaneBox, point: Vec2): boolean {
  return point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY;
}

export function boxesIntersect(a: PlaneBox, b: PlaneBox): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
}

export function boxContainsBox(outer: PlaneBox, inner: PlaneBox): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.maxX <= outer.maxX &&
    inner.minY >= outer.minY &&
    inner.maxY <= outer.maxY
  );
}

export function boxUnion(a: PlaneBox, b: PlaneBox): PlaneBox {
  return planeBox(
    Math.min(a.minX, b.minX),
    Math.min(a.minY, b.minY),
    Math.max(a.maxX, b.maxX),
    Math.max(a.maxY, b.maxY),
  );
}

export function boxWidth(box: PlaneBox): number {
  return box.maxX - box.minX;
}

export function boxHeight(box: PlaneBox): number {
  return box.maxY - box.minY;
}

export function boxArea(box: PlaneBox): number {
  return boxWidth(box) * boxHeight(box);
}

export function boxCentre(box: PlaneBox): Vec2 {
  return vec2((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
}

export function boxCorners(box: PlaneBox): Ring {
  return [
    vec2(box.minX, box.minY),
    vec2(box.maxX, box.minY),
    vec2(box.maxX, box.maxY),
    vec2(box.minX, box.maxY),
  ];
}

/** Grow a box by `amount` metres on every side. Shrinking below zero is refused. */
export function boxPad(box: PlaneBox, amount: number): PlaneBox {
  require_(Number.isFinite(amount), 'MALFORMED_INPUT', 'padding must be finite', { amount });
  return planeBox(box.minX - amount, box.minY - amount, box.maxX + amount, box.maxY + amount);
}

/**
 * Whether any two non-adjacent edges of the ring cross.
 *
 * Quadratic in the edge count, which is honest for the sizes this is used on —
 * validating a hand-authored ring, not sweeping a continent. Adjacent edges
 * share an endpoint by construction and are skipped.
 */
export function ringSelfIntersects(ring: Ring): boolean {
  const edges = ringEdges(ring);
  const n = edges.length;
  // Two vertices give two edges that are the same edge walked both ways. They
  // overlap completely, which is degeneracy rather than a crossing.
  if (n < 3) return false;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const adjacent = j === i + 1 || (i === 0 && j === n - 1);
      const result = segmentIntersection(edges[i] as Segment, edges[j] as Segment);
      if (result.kind === 'none') continue;
      if (adjacent && result.kind === 'touching') continue;
      if (adjacent && result.kind === 'point') continue;
      return true;
    }
  }
  return false;
}
