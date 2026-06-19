import { require_ } from '../core/errors.js';

/**
 * A point or a displacement in the projected plane, in metres.
 *
 * The same shape serves both roles: a point is the displacement from the
 * origin. Which role a value is playing is carried by the name of the function
 * consuming it, not by its type, because a type that distinguished them would
 * force a conversion at every call and buy nothing a reader does not already
 * know from context.
 */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/**
 * Below this, a cross product is treated as zero. It is an area in square
 * metres, so at any scale a map works at it sits far below the smallest
 * separation a caller can supply meaningfully.
 */
export const COLLINEAR_EPSILON = 1e-9;

/** Build a frozen vector, refusing anything that is not a finite number. */
export function vec2(x: number, y: number): Vec2 {
  require_(
    Number.isFinite(x) && Number.isFinite(y),
    'MALFORMED_INPUT',
    'coordinates must be finite',
    {
      x,
      y,
    },
  );
  return Object.freeze({ x, y });
}

/** The zero vector. */
export const ORIGIN: Vec2 = vec2(0, 0);

export function add(a: Vec2, b: Vec2): Vec2 {
  return vec2(a.x + b.x, a.y + b.y);
}

export function subtract(a: Vec2, b: Vec2): Vec2 {
  return vec2(a.x - b.x, a.y - b.y);
}

export function scale(v: Vec2, factor: number): Vec2 {
  return vec2(v.x * factor, v.y * factor);
}

export function negate(v: Vec2): Vec2 {
  return vec2(-v.x, -v.y);
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

/**
 * Twice the signed area of the triangle `(origin, a, b)`. Positive when `b`
 * lies counter-clockwise of `a`.
 */
export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function lengthSquared(v: Vec2): number {
  return v.x * v.x + v.y * v.y;
}

export function length(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distanceSquared(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/**
 * The unit vector in the same direction. The zero vector has no direction, so
 * it is returned unchanged rather than producing `NaN` — callers normalising a
 * whole array of edge vectors should not have to filter degenerate edges first,
 * and every consumer here treats a zero result as "no direction".
 */
export function normalize(v: Vec2): Vec2 {
  const len = length(v);
  return len === 0 ? ORIGIN : vec2(v.x / len, v.y / len);
}

/** Rotated a quarter turn counter-clockwise. */
export function perpendicular(v: Vec2): Vec2 {
  return vec2(-v.y, v.x);
}

export function rotate(v: Vec2, radians: number): Vec2 {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);
}

/** Rotate about `centre` rather than about the origin. */
export function rotateAround(v: Vec2, centre: Vec2, radians: number): Vec2 {
  return add(centre, rotate(subtract(v, centre), radians));
}

/** The angle from the positive x axis, counter-clockwise, in `(-pi, pi]`. */
export function angleOf(v: Vec2): number {
  return Math.atan2(v.y, v.x);
}

/**
 * The unsigned angle between two vectors, in `[0, pi]`.
 *
 * Computed through `atan2(|cross|, dot)`. The textbook `acos(dot / (|a| |b|))`
 * loses roughly half its significant digits when the vectors are nearly
 * parallel, which is precisely the case simplification cares about, and can
 * exceed one under rounding and produce `NaN`. This form does neither.
 */
export function angleBetween(a: Vec2, b: Vec2): number {
  return Math.atan2(Math.abs(cross(a, b)), dot(a, b));
}

/** The signed angle turning `a` onto `b`, counter-clockwise positive, in `(-pi, pi]`. */
export function signedAngleBetween(a: Vec2, b: Vec2): number {
  return Math.atan2(cross(a, b), dot(a, b));
}

export function lerpVec(a: Vec2, b: Vec2, t: number): Vec2 {
  return vec2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
}

export function midpointVec(a: Vec2, b: Vec2): Vec2 {
  return vec2((a.x + b.x) / 2, (a.y + b.y) / 2);
}

/** Exact componentwise equality. For a tolerance, use {@link vecClose}. */
export function sameVec(a: Vec2, b: Vec2): boolean {
  return a.x === b.x && a.y === b.y;
}

/** Componentwise equality within `tolerance` metres of separation. */
export function vecClose(a: Vec2, b: Vec2, tolerance = 1e-9): boolean {
  return distance(a, b) <= tolerance;
}

/**
 * Which way the path `a -> b -> c` turns: `1` counter-clockwise, `-1`
 * clockwise, `0` collinear within {@link COLLINEAR_EPSILON}.
 */
export function orientation(a: Vec2, b: Vec2, c: Vec2): -1 | 0 | 1 {
  const value = cross(subtract(b, a), subtract(c, a));
  if (value > COLLINEAR_EPSILON) return 1;
  if (value < -COLLINEAR_EPSILON) return -1;
  return 0;
}

/** `true` when the three points are collinear within {@link COLLINEAR_EPSILON}. */
export function collinear(a: Vec2, b: Vec2, c: Vec2): boolean {
  return orientation(a, b, c) === 0;
}
