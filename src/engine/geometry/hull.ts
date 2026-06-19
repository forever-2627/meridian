import { require_ } from '../core/errors.js';
import { boxCorners, planeBox, ringArea, type PlaneBox, type Ring } from './polygon.js';
import { distanceToLine, segment } from './segment.js';
import { COLLINEAR_EPSILON, cross, distance, subtract, vec2, type Vec2 } from './vector.js';

function compare(a: Vec2, b: Vec2): number {
  return a.x - b.x || a.y - b.y;
}

function dedupe(points: readonly Vec2[]): Vec2[] {
  const sorted = [...points].sort(compare);
  const out: Vec2[] = [];
  for (const point of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && last.x === point.x && last.y === point.y) continue;
    out.push(point);
  }
  return out;
}

/**
 * Andrew's monotone chain.
 *
 * Sort by x then y, sweep once building the lower chain and once building the
 * upper, popping from the chain while the last three points fail to turn
 * counter-clockwise. Collinear points are popped too, so the result carries no
 * three points on a line — which matters because the calipers below step by
 * edge, and a run of collinear vertices would be several edges of one direction.
 *
 * Fewer than three distinct points yield those points in sorted order. That is
 * the degenerate hull rather than an error: a caller taking the hull of one
 * point has asked a perfectly sensible question with a boring answer.
 */
export function convexHull(points: readonly Vec2[]): Ring {
  const sorted = dedupe(points);
  if (sorted.length <= 2) return sorted;

  const lower: Vec2[] = [];
  for (const point of sorted) {
    while (
      lower.length >= 2 &&
      cross(
        subtract(lower[lower.length - 1] as Vec2, lower[lower.length - 2] as Vec2),
        subtract(point, lower[lower.length - 2] as Vec2),
      ) <= COLLINEAR_EPSILON
    ) {
      lower.pop();
    }
    lower.push(point);
  }

  const upper: Vec2[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const point = sorted[i] as Vec2;
    while (
      upper.length >= 2 &&
      cross(
        subtract(upper[upper.length - 1] as Vec2, upper[upper.length - 2] as Vec2),
        subtract(point, upper[upper.length - 2] as Vec2),
      ) <= COLLINEAR_EPSILON
    ) {
      upper.pop();
    }
    upper.push(point);
  }

  lower.pop();
  upper.pop();
  // Collinear input leaves one point in each chain, which is the right answer:
  // the hull of a straight run is its two ends, not the whole run.
  return [...lower, ...upper];
}

/** The two hull vertices furthest apart, and their separation. */
export interface Diameter {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly length: number;
}

/**
 * Rotating calipers.
 *
 * For each hull edge, advance the opposite vertex while it keeps getting
 * further from that edge's line. The furthest pair overall is an antipodal
 * pair, and the diameter of a convex polygon is always attained by one. The
 * opposite vertex only ever moves forward, so the whole walk is linear in the
 * vertex count.
 */
export function hullDiameter(hull: Ring): Diameter {
  require_(hull.length > 0, 'EMPTY_GEOMETRY', 'a diameter needs at least one point');
  if (hull.length === 1) {
    return Object.freeze({ a: hull[0] as Vec2, b: hull[0] as Vec2, length: 0 });
  }
  if (hull.length === 2) {
    return Object.freeze({
      a: hull[0] as Vec2,
      b: hull[1] as Vec2,
      length: distance(hull[0] as Vec2, hull[1] as Vec2),
    });
  }

  const n = hull.length;
  let best: Diameter = Object.freeze({
    a: hull[0] as Vec2,
    b: hull[1] as Vec2,
    length: distance(hull[0] as Vec2, hull[1] as Vec2),
  });
  let opposite = 1;
  for (let i = 0; i < n; i += 1) {
    const a = hull[i] as Vec2;
    const b = hull[(i + 1) % n] as Vec2;
    const edge = segment(a, b);
    // The distance from an edge's line to the hull vertices is unimodal, so
    // advancing while it rises lands on the furthest one. The counter bounds
    // the walk against a degenerate hull whose distances are all equal.
    for (let steps = 0; steps < n; steps += 1) {
      const here = distanceToLine(edge, hull[opposite] as Vec2);
      const ahead = distanceToLine(edge, hull[(opposite + 1) % n] as Vec2);
      if (ahead <= here) break;
      opposite = (opposite + 1) % n;
    }
    const candidate = hull[opposite] as Vec2;
    for (const anchor of [a, b]) {
      const span = distance(anchor, candidate);
      if (span > best.length) {
        best = Object.freeze({ a: anchor, b: candidate, length: span });
      }
    }
  }
  return best;
}

/** A rectangle in the plane, not necessarily axis aligned. */
export interface OrientedRectangle {
  readonly corners: Ring;
  readonly area: number;
  /** The angle of the side the rectangle was built flush with, in radians. */
  readonly angle: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The smallest-area rectangle enclosing a convex hull.
 *
 * A minimum-area enclosing rectangle always has a side flush with a hull edge,
 * so trying every edge finds it. For each edge the hull is measured along the
 * edge direction and along its normal, which gives the rectangle's two extents
 * directly.
 *
 * The hull is the argument rather than a point set. Given a hull this is linear
 * in its vertex count, and hiding the sort inside would make an operation
 * advertised as cheap quietly not be.
 */
export function minimumAreaRectangle(hull: Ring): OrientedRectangle {
  require_(hull.length > 0, 'EMPTY_GEOMETRY', 'a rectangle needs at least one point');
  if (hull.length < 3) {
    const a = hull[0] as Vec2;
    const b = (hull[1] ?? hull[0]) as Vec2;
    const box = planeBox(
      Math.min(a.x, b.x),
      Math.min(a.y, b.y),
      Math.max(a.x, b.x),
      Math.max(a.y, b.y),
    );
    return Object.freeze({
      corners: boxCorners(box),
      area: 0,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      width: distance(a, b),
      height: 0,
    });
  }

  const n = hull.length;
  let best: OrientedRectangle | null = null;
  for (let i = 0; i < n; i += 1) {
    const a = hull[i] as Vec2;
    const b = hull[(i + 1) % n] as Vec2;
    const edge = subtract(b, a);
    const len = Math.hypot(edge.x, edge.y);
    if (len === 0) continue;
    const ux = edge.x / len;
    const uy = edge.y / len;

    let minAlong = Infinity;
    let maxAlong = -Infinity;
    let minAcross = Infinity;
    let maxAcross = -Infinity;
    for (const point of hull) {
      const dx = point.x - a.x;
      const dy = point.y - a.y;
      const along = dx * ux + dy * uy;
      const across = -dx * uy + dy * ux;
      if (along < minAlong) minAlong = along;
      if (along > maxAlong) maxAlong = along;
      if (across < minAcross) minAcross = across;
      if (across > maxAcross) maxAcross = across;
    }

    const width = maxAlong - minAlong;
    const height = maxAcross - minAcross;
    const area = width * height;
    if (best !== null && area >= best.area) continue;

    const corner = (along: number, across: number): Vec2 =>
      vec2(a.x + along * ux - across * uy, a.y + along * uy + across * ux);
    best = Object.freeze({
      corners: [
        corner(minAlong, minAcross),
        corner(maxAlong, minAcross),
        corner(maxAlong, maxAcross),
        corner(minAlong, maxAcross),
      ],
      area,
      angle: Math.atan2(uy, ux),
      width,
      height,
    });
  }
  return best as OrientedRectangle;
}

/** The axis-aligned box of a hull, which needs no calipers. */
export function hullBox(hull: Ring): PlaneBox {
  require_(hull.length > 0, 'EMPTY_GEOMETRY', 'a box needs at least one point');
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of hull) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return planeBox(minX, minY, maxX, maxY);
}

/**
 * Whether a point lies inside a counter-clockwise convex ring, boundary
 * included. Linear, and simpler than the crossing-number rule because convexity
 * means every edge must agree.
 */
export function pointInConvexRing(hull: Ring, point: Vec2): boolean {
  const n = hull.length;
  if (n === 0) return false;
  if (n === 1) {
    return (hull[0] as Vec2).x === point.x && (hull[0] as Vec2).y === point.y;
  }
  for (let i = 0; i < n; i += 1) {
    const a = hull[i] as Vec2;
    const b = hull[(i + 1) % n] as Vec2;
    if (cross(subtract(b, a), subtract(point, a)) < -COLLINEAR_EPSILON) return false;
  }
  return true;
}

/** The area a hull encloses. Zero for a degenerate one. */
export function hullArea(hull: Ring): number {
  return ringArea(hull);
}
