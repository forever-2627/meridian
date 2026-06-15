import { EARTH_MEAN_RADIUS_M } from '../core/constants.js';
import { GeoError } from '../core/errors.js';
import { normalizeBearing, normalizeRadians, toDegrees, toRadians } from '../core/units.js';
import { latLng, samePlace, type LatLng } from './types.js';

/**
 * Below this difference in stretched latitude the ratio that gives the course's
 * north-south component is 0/0, and the limit is substituted instead.
 */
const FLAT_COURSE_EPSILON = 1e-11;

/**
 * The inverse Gudermannian: latitude stretched so that a constant-bearing course
 * plots as a straight line. This is the Mercator ordinate, and it is why the
 * projection is the one navigators used.
 */
export function stretchedLatitude(phi: number): number {
  return Math.log(Math.tan(Math.PI / 4 + phi / 2));
}

/**
 * The shortest signed longitude difference from `from` to `to`, in radians.
 * A course from 179E to 179W is two degrees eastward, not 358 westward.
 */
function shortestLongitudeDelta(from: LatLng, to: LatLng): number {
  return normalizeRadians(toRadians(to.lon - from.lon));
}

/**
 * Length in metres of the rhumb line between two positions — the course that
 * crosses every meridian at the same angle.
 *
 * It is longer than the great circle everywhere except along a meridian or the
 * equator, and it is what a compass course actually follows.
 */
export function rhumbDistance(from: LatLng, to: LatLng, radius = EARTH_MEAN_RADIUS_M): number {
  const phi1 = toRadians(from.lat);
  const phi2 = toRadians(to.lat);
  const dPhi = phi2 - phi1;
  const dLambda = shortestLongitudeDelta(from, to);
  const dPsi = stretchedLatitude(phi2) - stretchedLatitude(phi1);
  // On an east-west course dPhi and dPsi are both zero and their ratio is 0/0.
  // The limit of that ratio as the course flattens is cos(phi), which is what
  // stands in for it here — not an approximation, the actual limit.
  const q = Math.abs(dPsi) > FLAT_COURSE_EPSILON ? dPhi / dPsi : Math.cos(phi1);
  return Math.sqrt(dPhi * dPhi + q * q * dLambda * dLambda) * radius;
}

/**
 * The constant bearing of the rhumb line from one position to another, degrees
 * in `[0, 360)`.
 */
export function rhumbBearing(from: LatLng, to: LatLng): number {
  if (samePlace(from, to)) {
    throw new GeoError('DEGENERATE_GEOMETRY', 'no rhumb bearing between coincident positions', {
      from,
      to,
    });
  }
  const dPsi = stretchedLatitude(toRadians(to.lat)) - stretchedLatitude(toRadians(from.lat));
  return normalizeBearing(toDegrees(Math.atan2(shortestLongitudeDelta(from, to), dPsi)));
}

/**
 * Where a constant-bearing course of `metres` from `origin` ends up.
 *
 * A course that would cross a pole is refused: the rhumb line spirals into the
 * pole without ever reaching it, so there is no destination to report.
 */
export function rhumbDestination(
  origin: LatLng,
  bearing: number,
  metres: number,
  radius = EARTH_MEAN_RADIUS_M,
): LatLng {
  if (!Number.isFinite(metres)) {
    throw new GeoError('MALFORMED_INPUT', 'distance must be finite', { metres });
  }
  const delta = metres / radius;
  const theta = toRadians(normalizeBearing(bearing));
  const phi1 = toRadians(origin.lat);
  const dPhi = delta * Math.cos(theta);
  const phi2 = phi1 + dPhi;
  if (Math.abs(phi2) > Math.PI / 2) {
    throw new GeoError('PROJECTION_DOMAIN', 'a rhumb line course cannot cross a pole', {
      origin,
      bearing,
      metres,
    });
  }
  const dPsi = stretchedLatitude(phi2) - stretchedLatitude(phi1);
  const q = Math.abs(dPsi) > FLAT_COURSE_EPSILON ? dPhi / dPsi : Math.cos(phi1);
  const dLambda = (delta * Math.sin(theta)) / q;
  return latLng(toDegrees(normalizeRadians(toRadians(origin.lon) + dLambda)), toDegrees(phi2));
}

/**
 * The midpoint of a rhumb line, which lies on the same constant bearing and is
 * not in general the great-circle midpoint.
 */
export function rhumbMidpoint(a: LatLng, b: LatLng): LatLng {
  const phi1 = toRadians(a.lat);
  const phi2 = toRadians(b.lat);
  let lambda1 = toRadians(a.lon);
  const lambda2 = toRadians(b.lon);
  if (Math.abs(lambda2 - lambda1) > Math.PI) {
    lambda1 += 2 * Math.PI;
  }
  const phi3 = (phi1 + phi2) / 2;
  const f1 = Math.tan(Math.PI / 4 + phi1 / 2);
  const f2 = Math.tan(Math.PI / 4 + phi2 / 2);
  const f3 = Math.tan(Math.PI / 4 + phi3 / 2);
  let lambda3 =
    ((lambda2 - lambda1) * Math.log(f3) + lambda1 * Math.log(f2) - lambda2 * Math.log(f1)) /
    Math.log(f2 / f1);
  if (!Number.isFinite(lambda3)) {
    // Parallel course: the stretched latitudes coincide and the ratio above is
    // degenerate, so the midpoint is simply half way along the parallel.
    lambda3 = (lambda1 + lambda2) / 2;
  }
  return latLng(toDegrees(normalizeRadians(lambda3)), toDegrees(phi3));
}

/** The sum of the rhumb legs of a path, in metres. */
export function rhumbPathLength(path: readonly LatLng[], radius = EARTH_MEAN_RADIUS_M): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += rhumbDistance(path[i - 1] as LatLng, path[i] as LatLng, radius);
  }
  return total;
}
