import { EARTH_MEAN_RADIUS_M } from '../core/constants.js';
import { GeoError } from '../core/errors.js';
import { normalizeBearing, normalizeRadians, toDegrees, toRadians } from '../core/units.js';
import { antipode, latLng, samePlace, type LatLng } from './types.js';

/**
 * Great-circle distance in metres, by the haversine formula.
 *
 * The half-angle form is not interchangeable with the spherical law of cosines
 * here. For two points a metre apart, `cos(d/R)` is 1 to within a rounding step
 * of double precision, and the law of cosines recovers `d` by inverting exactly
 * the digits that were lost. Haversine keeps them.
 */
export function distance(from: LatLng, to: LatLng, radius = EARTH_MEAN_RADIUS_M): number {
  const phi1 = toRadians(from.lat);
  const phi2 = toRadians(to.lat);
  const dPhi = phi2 - phi1;
  const dLambda = toRadians(to.lon - from.lon);
  const sinHalfPhi = Math.sin(dPhi / 2);
  const sinHalfLambda = Math.sin(dLambda / 2);
  const a =
    sinHalfPhi * sinHalfPhi + Math.cos(phi1) * Math.cos(phi2) * sinHalfLambda * sinHalfLambda;
  // `a` can exceed 1 by a rounding step for antipodal points; atan2 of the
  // clamped value is still the right answer and Math.sqrt of a negative is not.
  const clamped = Math.min(1, Math.max(0, a));
  return 2 * radius * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
}

/**
 * The initial bearing of the great circle from `from` to `to`, degrees clockwise
 * from north in `[0, 360)`.
 *
 * A great circle's bearing changes along its length, so this is the heading at
 * the moment of departure and not the heading anywhere else on the path.
 */
export function initialBearing(from: LatLng, to: LatLng): number {
  if (samePlace(from, to)) {
    throw new GeoError('DEGENERATE_GEOMETRY', 'no bearing between coincident positions', {
      from,
      to,
    });
  }
  const phi1 = toRadians(from.lat);
  const phi2 = toRadians(to.lat);
  const dLambda = toRadians(to.lon - from.lon);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return normalizeBearing(toDegrees(Math.atan2(y, x)));
}

/** The bearing at arrival: the reverse of the initial bearing of the return leg. */
export function finalBearing(from: LatLng, to: LatLng): number {
  return normalizeBearing(initialBearing(to, from) + 180);
}

/**
 * The point reached by travelling `metres` from `origin` along a great circle
 * departing on `bearing`.
 */
export function destination(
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
  const lambda1 = toRadians(origin.lon);
  const sinPhi2 =
    Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
  const phi2 = Math.asin(Math.min(1, Math.max(-1, sinPhi2)));
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * sinPhi2,
    );
  return latLng(toDegrees(normalizeRadians(lambda2)), toDegrees(phi2));
}

/**
 * The half-way point along the great circle between two positions.
 *
 * Antipodal positions have no midpoint: every great circle through one passes
 * through the other, so there are infinitely many candidates and no reason to
 * prefer one.
 */
export function midpoint(a: LatLng, b: LatLng): LatLng {
  if (samePlace(a, antipode(b), 1e-9)) {
    throw new GeoError('DEGENERATE_GEOMETRY', 'antipodal positions have no unique midpoint', {
      a,
      b,
    });
  }
  const phi1 = toRadians(a.lat);
  const phi2 = toRadians(b.lat);
  const lambda1 = toRadians(a.lon);
  const dLambda = toRadians(b.lon - a.lon);
  const bx = Math.cos(phi2) * Math.cos(dLambda);
  const by = Math.cos(phi2) * Math.sin(dLambda);
  const phi3 = Math.atan2(
    Math.sin(phi1) + Math.sin(phi2),
    Math.sqrt((Math.cos(phi1) + bx) * (Math.cos(phi1) + bx) + by * by),
  );
  const lambda3 = lambda1 + Math.atan2(by, Math.cos(phi1) + bx);
  return latLng(toDegrees(normalizeRadians(lambda3)), toDegrees(phi3));
}

/**
 * The point at fraction `t` of the way along the great circle from `a` to `b`,
 * by spherical linear interpolation. `t` outside `[0, 1]` extrapolates along the
 * same circle.
 */
export function interpolate(a: LatLng, b: LatLng, t: number, radius = EARTH_MEAN_RADIUS_M): LatLng {
  const delta = distance(a, b, radius) / radius;
  if (delta === 0) return latLng(a.lon, a.lat);
  const sinDelta = Math.sin(delta);
  if (sinDelta === 0) {
    throw new GeoError('DEGENERATE_GEOMETRY', 'cannot interpolate between antipodal positions', {
      a,
      b,
    });
  }
  const wa = Math.sin((1 - t) * delta) / sinDelta;
  const wb = Math.sin(t * delta) / sinDelta;
  const phi1 = toRadians(a.lat);
  const phi2 = toRadians(b.lat);
  const lambda1 = toRadians(a.lon);
  const lambda2 = toRadians(b.lon);
  const x = wa * Math.cos(phi1) * Math.cos(lambda1) + wb * Math.cos(phi2) * Math.cos(lambda2);
  const y = wa * Math.cos(phi1) * Math.sin(lambda1) + wb * Math.cos(phi2) * Math.sin(lambda2);
  const z = wa * Math.sin(phi1) + wb * Math.sin(phi2);
  return latLng(toDegrees(Math.atan2(y, x)), toDegrees(Math.atan2(z, Math.hypot(x, y))));
}

/**
 * Signed distance in metres from `point` to the great circle through `start` and
 * `end`. Positive means `point` lies to the left of the path.
 */
export function crossTrackDistance(
  point: LatLng,
  start: LatLng,
  end: LatLng,
  radius = EARTH_MEAN_RADIUS_M,
): number {
  if (samePlace(start, end)) {
    throw new GeoError('DEGENERATE_GEOMETRY', 'path needs two distinct endpoints', { start, end });
  }
  const delta13 = distance(start, point, radius) / radius;
  if (delta13 === 0) return 0;
  const theta13 = toRadians(initialBearing(start, point));
  const theta12 = toRadians(initialBearing(start, end));
  return Math.asin(Math.sin(delta13) * Math.sin(theta13 - theta12)) * radius;
}

/**
 * Distance in metres from `start` along the path towards `end` to the point
 * where the perpendicular from `point` meets it. Negative when the foot lies
 * behind `start`.
 */
export function alongTrackDistance(
  point: LatLng,
  start: LatLng,
  end: LatLng,
  radius = EARTH_MEAN_RADIUS_M,
): number {
  const delta13 = distance(start, point, radius) / radius;
  if (delta13 === 0) return 0;
  const dxt = crossTrackDistance(point, start, end, radius) / radius;
  const cosRatio = Math.cos(delta13) / Math.cos(dxt);
  const along = Math.acos(Math.min(1, Math.max(-1, cosRatio))) * radius;
  const theta13 = toRadians(initialBearing(start, point));
  const theta12 = toRadians(initialBearing(start, end));
  return Math.cos(theta13 - theta12) < 0 ? -along : along;
}

/** The sum of the great-circle legs of a path, in metres. */
export function pathLength(path: readonly LatLng[], radius = EARTH_MEAN_RADIUS_M): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += distance(path[i - 1] as LatLng, path[i] as LatLng, radius);
  }
  return total;
}
