import { require_ } from '../core/errors.js';
import {
  COLLINEAR_EPSILON,
  cross,
  distance,
  dot,
  lengthSquared,
  lerpVec,
  orientation,
  sameVec,
  subtract,
  vec2,
  type Vec2,
} from './vector.js';

/** A straight piece of the plane between two points. Zero length is legal. */
export interface Segment {
  readonly a: Vec2;
  readonly b: Vec2;
}

export function segment(a: Vec2, b: Vec2): Segment {
  return Object.freeze({ a, b });
}

export function segmentVector(s: Segment): Vec2 {
  return subtract(s.b, s.a);
}

export function segmentLength(s: Segment): number {
  return distance(s.a, s.b);
}

/** The point a fraction `t` of the way from `a` to `b`. `t` is not clamped. */
export function pointAt(s: Segment, t: number): Vec2 {
  return lerpVec(s.a, s.b, t);
}

/** Where on a segment a foot of perpendicular landed. */
export interface FootOfPerpendicular {
  readonly point: Vec2;
  /** Position along the segment, clamped to `[0, 1]`. */
  readonly t: number;
  /** Separation between the query point and {@link point}. */
  readonly distance: number;
}

/**
 * The closest point of `s` to `point`, together with where along `s` it fell.
 *
 * The parameter is returned rather than left to be recovered from the point,
 * because near an endpoint the recovery divides two nearly equal differences
 * and loses the precision a caller walking a polyline depends on.
 *
 * A zero-length segment is not an error: its closest point is its own single
 * point, at `t = 0`.
 */
export function closestPointOnSegment(s: Segment, point: Vec2): FootOfPerpendicular {
  const ab = subtract(s.b, s.a);
  const denominator = lengthSquared(ab);
  if (denominator === 0) {
    return Object.freeze({ point: s.a, t: 0, distance: distance(s.a, point) });
  }
  const raw = dot(subtract(point, s.a), ab) / denominator;
  const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
  const foot = lerpVec(s.a, s.b, t);
  return Object.freeze({ point: foot, t, distance: distance(foot, point) });
}

/** The shortest distance from a point to a segment. */
export function distanceToSegment(s: Segment, point: Vec2): number {
  return closestPointOnSegment(s, point).distance;
}

/**
 * The perpendicular distance from a point to the infinite line through `s`.
 *
 * For a degenerate segment there is no line, and the distance to the point it
 * collapsed to is returned instead.
 */
export function distanceToLine(s: Segment, point: Vec2): number {
  const ab = subtract(s.b, s.a);
  const len = Math.hypot(ab.x, ab.y);
  if (len === 0) return distance(s.a, point);
  return Math.abs(cross(ab, subtract(point, s.a))) / len;
}

/** How two segments meet. */
export type IntersectionKind = 'none' | 'point' | 'touching' | 'collinear';

export interface Intersection {
  readonly kind: IntersectionKind;
  /** Present for `point` and `touching`; the single meeting point. */
  readonly point?: Vec2;
  /** Present for `collinear`; the shared sub-segment, possibly of zero length. */
  readonly overlap?: Segment;
}

const NO_INTERSECTION: Intersection = Object.freeze({ kind: 'none' });

function onSegment(s: Segment, point: Vec2): boolean {
  if (orientation(s.a, s.b, point) !== 0) return false;
  const minX = Math.min(s.a.x, s.b.x) - COLLINEAR_EPSILON;
  const maxX = Math.max(s.a.x, s.b.x) + COLLINEAR_EPSILON;
  const minY = Math.min(s.a.y, s.b.y) - COLLINEAR_EPSILON;
  const maxY = Math.max(s.a.y, s.b.y) + COLLINEAR_EPSILON;
  return point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY;
}

/** Whether a point lies on a segment, within the collinearity tolerance. */
export function segmentContainsPoint(s: Segment, point: Vec2): boolean {
  return onSegment(s, point);
}

function collinearOverlap(p: Segment, q: Segment): Intersection {
  // Project all four endpoints onto p's direction and intersect the intervals.
  const direction = subtract(p.b, p.a);
  const denominator = lengthSquared(direction);
  if (denominator === 0) {
    // p is a single point: it either lies on q or it does not.
    return onSegment(q, p.a) ? Object.freeze({ kind: 'point', point: p.a }) : NO_INTERSECTION;
  }
  const project = (point: Vec2): number => dot(subtract(point, p.a), direction) / denominator;
  const qLow = Math.min(project(q.a), project(q.b));
  const qHigh = Math.max(project(q.a), project(q.b));
  const low = Math.max(0, qLow);
  const high = Math.min(1, qHigh);
  if (low > high) return NO_INTERSECTION;
  const from = lerpVec(p.a, p.b, low);
  const to = lerpVec(p.a, p.b, high);
  if (low === high) return Object.freeze({ kind: 'point', point: from });
  return Object.freeze({ kind: 'collinear', overlap: segment(from, to) });
}

/**
 * Where two segments meet, and in what manner.
 *
 * `touching` — an endpoint of one lying on the other — is reported separately
 * from `point`. A caller assembling a ring cares whether two edges cross or
 * merely share a vertex, and collapsing the two would force every such caller
 * to compare endpoints again afterwards.
 */
export function segmentIntersection(p: Segment, q: Segment): Intersection {
  const r = subtract(p.b, p.a);
  const s = subtract(q.b, q.a);
  const denominator = cross(r, s);
  const qp = subtract(q.a, p.a);

  if (Math.abs(denominator) <= COLLINEAR_EPSILON) {
    // Parallel. Either collinear, or never meeting.
    if (Math.abs(cross(qp, r)) > COLLINEAR_EPSILON) return NO_INTERSECTION;
    return collinearOverlap(p, q);
  }

  const t = cross(qp, s) / denominator;
  const u = cross(qp, r) / denominator;
  if (t < 0 || t > 1 || u < 0 || u > 1) return NO_INTERSECTION;

  const point = lerpVec(p.a, p.b, t);
  const atEndpoint = t <= 0 || t >= 1 || u <= 0 || u >= 1;
  return Object.freeze({ kind: atEndpoint ? 'touching' : 'point', point });
}

/** Whether two segments meet at all, in any manner. */
export function segmentsIntersect(p: Segment, q: Segment): boolean {
  return segmentIntersection(p, q).kind !== 'none';
}

/**
 * The shortest distance between two segments.
 *
 * Zero when they meet; otherwise the smallest of the four point-to-segment
 * distances, which is the minimum because two disjoint convex sets attain their
 * separation with at least one witness at a vertex.
 */
export function segmentDistance(p: Segment, q: Segment): number {
  if (segmentsIntersect(p, q)) return 0;
  return Math.min(
    distanceToSegment(p, q.a),
    distanceToSegment(p, q.b),
    distanceToSegment(q, p.a),
    distanceToSegment(q, p.b),
  );
}

/** Total length of a polyline, in metres. Fewer than two points measures zero. */
export function polylineLength(points: readonly Vec2[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += distance(points[i - 1] as Vec2, points[i] as Vec2);
  }
  return total;
}

/**
 * The point a given distance along a polyline, measured from its start.
 *
 * Distances past the end return the last point, and negative distances the
 * first, so a caller placing a marker need not clamp beforehand.
 */
export function pointAlongPolyline(points: readonly Vec2[], along: number): Vec2 {
  require_(points.length > 0, 'EMPTY_GEOMETRY', 'a polyline needs at least one point');
  require_(Number.isFinite(along), 'MALFORMED_INPUT', 'distance must be finite', { along });
  if (points.length === 1 || along <= 0) return points[0] as Vec2;
  let remaining = along;
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1] as Vec2;
    const to = points[i] as Vec2;
    const step = distance(from, to);
    if (step === 0) continue;
    if (remaining <= step) return lerpVec(from, to, remaining / step);
    remaining -= step;
  }
  return points[points.length - 1] as Vec2;
}

/**
 * The closest point of a polyline to a query point, with the index of the
 * segment it fell on and the distance along the polyline to reach it.
 */
export interface PolylineProjection {
  readonly point: Vec2;
  readonly segmentIndex: number;
  readonly distance: number;
  readonly along: number;
}

export function projectOntoPolyline(points: readonly Vec2[], query: Vec2): PolylineProjection {
  require_(points.length > 0, 'EMPTY_GEOMETRY', 'a polyline needs at least one point');
  if (points.length === 1) {
    return Object.freeze({
      point: points[0] as Vec2,
      segmentIndex: 0,
      distance: distance(points[0] as Vec2, query),
      along: 0,
    });
  }
  let best: PolylineProjection | null = null;
  let travelled = 0;
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1] as Vec2;
    const to = points[i] as Vec2;
    const step = distance(from, to);
    const foot = closestPointOnSegment(segment(from, to), query);
    if (best === null || foot.distance < best.distance) {
      best = Object.freeze({
        point: foot.point,
        segmentIndex: i - 1,
        distance: foot.distance,
        along: travelled + foot.t * step,
      });
    }
    travelled += step;
  }
  return best as PolylineProjection;
}

/** Split a polyline at a distance along it, returning the two halves. */
export function splitPolylineAt(
  points: readonly Vec2[],
  along: number,
): { readonly head: Vec2[]; readonly tail: Vec2[] } {
  require_(points.length > 0, 'EMPTY_GEOMETRY', 'a polyline needs at least one point');
  const total = polylineLength(points);
  if (along <= 0) return { head: [points[0] as Vec2], tail: [...points] };
  if (along >= total) return { head: [...points], tail: [points[points.length - 1] as Vec2] };
  const cut = pointAlongPolyline(points, along);
  const head: Vec2[] = [points[0] as Vec2];
  const tail: Vec2[] = [cut];
  let travelled = 0;
  for (let i = 1; i < points.length; i += 1) {
    const step = distance(points[i - 1] as Vec2, points[i] as Vec2);
    if (travelled + step < along) {
      head.push(points[i] as Vec2);
    } else if (travelled >= along) {
      tail.push(points[i] as Vec2);
    } else {
      head.push(cut);
      // When the cut lands exactly on a vertex, that vertex is already the head
      // of the tail and must not be repeated.
      if (!sameVec(cut, points[i] as Vec2)) tail.push(points[i] as Vec2);
    }
    travelled += step;
  }
  return { head, tail };
}

/** A point offset perpendicularly from a segment by `offset` metres to its left. */
export function offsetSegment(s: Segment, offset: number): Segment {
  const direction = subtract(s.b, s.a);
  const len = Math.hypot(direction.x, direction.y);
  if (len === 0) return s;
  const nx = (-direction.y / len) * offset;
  const ny = (direction.x / len) * offset;
  return segment(vec2(s.a.x + nx, s.a.y + ny), vec2(s.b.x + nx, s.b.y + ny));
}
