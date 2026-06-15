import {
  DEG_TO_RAD,
  METRES_PER_FOOT,
  METRES_PER_NAUTICAL_MILE,
  METRES_PER_STATUTE_MILE,
  RAD_TO_DEG,
  TAU,
} from './constants.js';
import { GeoError } from './errors.js';

/** Degrees to radians. */
export function toRadians(degrees: number): number {
  return degrees * DEG_TO_RAD;
}

/** Radians to degrees. */
export function toDegrees(radians: number): number {
  return radians * RAD_TO_DEG;
}

/**
 * Fold a longitude into `[-180, 180)`. The half-open interval matters: the
 * antimeridian has a single representation, `-180`, so two longitudes that name
 * the same meridian always compare equal after normalisation.
 */
export function normalizeLongitude(degrees: number): number {
  if (!Number.isFinite(degrees)) {
    throw new GeoError('INVALID_LONGITUDE', 'longitude must be finite', { degrees });
  }
  const folded = ((((degrees + 180) % 360) + 360) % 360) - 180;
  // `-0` and `180` both arise from the modulo above; neither belongs in the range.
  return Object.is(folded, -0) ? 0 : folded;
}

/**
 * Fold a bearing into `[0, 360)`. Unlike longitude this interval is closed at
 * zero, because north is conventionally 0 rather than -180.
 */
export function normalizeBearing(degrees: number): number {
  if (!Number.isFinite(degrees)) {
    throw new GeoError('MALFORMED_INPUT', 'bearing must be finite', { degrees });
  }
  const folded = ((degrees % 360) + 360) % 360;
  return Object.is(folded, -0) ? 0 : folded;
}

/** Fold an angle in radians into `[-pi, pi)`. */
export function normalizeRadians(radians: number): number {
  const folded = ((((radians + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
  return Object.is(folded, -0) ? 0 : folded;
}

/**
 * The signed angular difference `to - from`, folded into `(-180, 180]`. This is
 * the shortest turn from one bearing to the other: positive is clockwise.
 */
export function bearingDelta(from: number, to: number): number {
  const raw = normalizeBearing(to) - normalizeBearing(from);
  const folded = ((((raw + 180) % 360) + 360) % 360) - 180;
  // The fold above sends an exact half-turn to -180; the contract says +180.
  return folded === -180 ? 180 : folded;
}

/** Reject a latitude outside `[-90, 90]`, returning it unchanged otherwise. */
export function assertLatitude(degrees: number): number {
  if (!Number.isFinite(degrees) || degrees < -90 || degrees > 90) {
    throw new GeoError('INVALID_LATITUDE', 'latitude must lie in [-90, 90]', { degrees });
  }
  return degrees;
}

/** Clamp a latitude into `[-90, 90]` rather than rejecting it. */
export function clampLatitude(degrees: number): number {
  if (!Number.isFinite(degrees)) {
    throw new GeoError('INVALID_LATITUDE', 'latitude must be finite', { degrees });
  }
  return Math.min(90, Math.max(-90, degrees));
}

/** Clamp `value` into `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Linear interpolation from `a` to `b` at fraction `t`, unclamped. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Where `value` sits between `a` and `b`, as a fraction. The inverse of
 * {@link lerp}; returns 0 when the interval is degenerate rather than dividing
 * by zero.
 */
export function inverseLerp(a: number, b: number, value: number): number {
  return a === b ? 0 : (value - a) / (b - a);
}

/** Metres to nautical miles. */
export function metresToNauticalMiles(metres: number): number {
  return metres / METRES_PER_NAUTICAL_MILE;
}

/** Metres to statute miles. */
export function metresToMiles(metres: number): number {
  return metres / METRES_PER_STATUTE_MILE;
}

/** Metres to feet. */
export function metresToFeet(metres: number): number {
  return metres / METRES_PER_FOOT;
}

/** Nautical miles to metres. */
export function nauticalMilesToMetres(nm: number): number {
  return nm * METRES_PER_NAUTICAL_MILE;
}

/** Statute miles to metres. */
export function milesToMetres(miles: number): number {
  return miles * METRES_PER_STATUTE_MILE;
}

/** Feet to metres. */
export function feetToMetres(feet: number): number {
  return feet * METRES_PER_FOOT;
}

/**
 * Round to `digits` decimal places, away from zero on a tie. `Math.round` biases
 * ties toward positive infinity, which makes rounded coordinates asymmetric
 * about the equator; this does not.
 */
export function roundTo(value: number, digits: number): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  const scaled = value * factor;
  const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled));
  return rounded / factor;
}

/**
 * Compare two floating-point values for practical equality, using a tolerance
 * that scales with magnitude so it stays meaningful for both metre-scale and
 * degree-scale quantities.
 */
export function approxEqual(a: number, b: number, epsilon = 1e-9): boolean {
  if (a === b) return true;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= epsilon * Math.max(1, Math.abs(a), Math.abs(b));
}
