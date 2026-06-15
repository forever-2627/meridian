import { GeoError } from '../core/errors.js';

/**
 * A reference ellipsoid. Only `a` and `invF` are stored; every other parameter
 * is derived on construction, so a registry entry cannot carry two values that
 * disagree with each other.
 */
export interface Ellipsoid {
  readonly name: string;
  /** Semi-major axis, metres. */
  readonly a: number;
  /** Inverse flattening. */
  readonly invF: number;
  /** Flattening, `1 / invF`. */
  readonly f: number;
  /** Semi-minor axis, `a(1 - f)`. */
  readonly b: number;
  /** First eccentricity squared, `f(2 - f)`. */
  readonly e2: number;
  /** Second eccentricity squared, `e2 / (1 - e2)`. */
  readonly ep2: number;
}

function derive(name: string, a: number, invF: number): Ellipsoid {
  const f = 1 / invF;
  const b = a * (1 - f);
  const e2 = f * (2 - f);
  return { name, a, invF, f, b, e2, ep2: e2 / (1 - e2) };
}

export const WGS84 = derive('WGS84', 6378137, 298.257223563);
export const GRS80 = derive('GRS80', 6378137, 298.257222101);
export const AIRY1830 = derive('AIRY1830', 6377563.396, 299.3249646);
export const BESSEL1841 = derive('BESSEL1841', 6377397.155, 299.1528128);
export const CLARKE1866 = derive('CLARKE1866', 6378206.4, 294.9786982);
export const INTL1924 = derive('INTL1924', 6378388, 297);

const REGISTRY = new Map<string, Ellipsoid>(
  [WGS84, GRS80, AIRY1830, BESSEL1841, CLARKE1866, INTL1924].map((e) => [e.name, e]),
);

/** Look up an ellipsoid by name, case-insensitively. */
export function ellipsoidByName(name: string): Ellipsoid {
  const found = REGISTRY.get(name.trim().toUpperCase());
  if (!found) {
    throw new GeoError('UNKNOWN_DATUM', `no ellipsoid named ${name}`, {
      name,
      known: [...REGISTRY.keys()],
    });
  }
  return found;
}

/** Every ellipsoid the registry holds, in insertion order. */
export function knownEllipsoids(): readonly Ellipsoid[] {
  return [...REGISTRY.values()];
}

/**
 * Radius of curvature in the prime vertical at geodetic latitude `phi`
 * (radians) — the distance from the surface to the minor axis along the normal.
 */
export function primeVerticalRadius(ellipsoid: Ellipsoid, phi: number): number {
  const s = Math.sin(phi);
  return ellipsoid.a / Math.sqrt(1 - ellipsoid.e2 * s * s);
}

/** Radius of curvature in the meridian at geodetic latitude `phi` (radians). */
export function meridionalRadius(ellipsoid: Ellipsoid, phi: number): number {
  const s = Math.sin(phi);
  const w = 1 - ellipsoid.e2 * s * s;
  return (ellipsoid.a * (1 - ellipsoid.e2)) / (w * Math.sqrt(w));
}

/**
 * Gaussian mean radius of curvature at `phi` (radians) — the geometric mean of
 * the two principal radii, and the sphere that best matches the ellipsoid
 * locally.
 */
export function gaussianRadius(ellipsoid: Ellipsoid, phi: number): number {
  return Math.sqrt(meridionalRadius(ellipsoid, phi) * primeVerticalRadius(ellipsoid, phi));
}

/**
 * Meridional arc from the equator to geodetic latitude `phi` (radians), metres.
 * The series is in terms of the third flattening `n`, which converges far faster
 * than the classical `e2` series.
 */
export function meridionalArc(ellipsoid: Ellipsoid, phi: number): number {
  const n = ellipsoid.f / (2 - ellipsoid.f);
  const n2 = n * n;
  const n3 = n2 * n;
  const n4 = n3 * n;
  const aHat = (ellipsoid.a / (1 + n)) * (1 + n2 / 4 + n4 / 64);
  const c2 = -(3 / 2) * n + (9 / 16) * n3;
  const c4 = (15 / 16) * n2 - (15 / 32) * n4;
  const c6 = -(35 / 48) * n3;
  const c8 = (315 / 512) * n4;
  return (
    aHat *
    (phi +
      c2 * Math.sin(2 * phi) +
      c4 * Math.sin(4 * phi) +
      c6 * Math.sin(6 * phi) +
      c8 * Math.sin(8 * phi))
  );
}

/**
 * Authalic radius — the sphere with the same surface area as the ellipsoid. The
 * equal-area projections use it so that their areas match the ellipsoid's.
 */
export function authalicRadius(ellipsoid: Ellipsoid): number {
  const { a, b, e2 } = ellipsoid;
  const e = Math.sqrt(e2);
  if (e === 0) return a;
  // (b^2 / 2e) * ln((1+e)/(1-e)) is (b^2 / e) * atanh(e); the latter keeps its
  // significant digits at the small eccentricities every real ellipsoid has.
  return Math.sqrt((a * a + ((b * b) / e) * Math.atanh(e)) / 2);
}
