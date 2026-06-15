import { GeoError } from '../core/errors.js';
import { normalizeBearing, normalizeRadians, toDegrees, toRadians } from '../core/units.js';
import { WGS84, type Ellipsoid } from './ellipsoid.js';
import { latLng, samePlace, type LatLng } from './types.js';

/** Convergence tolerance for the iteration, in radians of longitude difference. */
const TOLERANCE = 1e-12;

/** How many iterations the solver is allowed before it gives up. */
const MAX_ITERATIONS = 200;

/** The result of solving the inverse problem between two positions. */
export interface InverseSolution {
  /** Geodesic distance, metres. */
  readonly distance: number;
  /** Bearing at the departure point, degrees in `[0, 360)`. */
  readonly initialBearing: number;
  /** Bearing at the arrival point, degrees in `[0, 360)`. */
  readonly finalBearing: number;
  /** How many iterations the solution took. */
  readonly iterations: number;
}

/** The result of solving the direct problem. */
export interface DirectSolution {
  /** Where the journey ends. */
  readonly point: LatLng;
  /** Bearing on arrival, degrees in `[0, 360)`. */
  readonly finalBearing: number;
}

/**
 * Vincenty's inverse formula: the geodesic distance and both bearings between
 * two positions on an ellipsoid.
 *
 * The iteration does not converge for nearly antipodal positions — it
 * oscillates between two values instead of settling — so the solver raises
 * `NON_CONVERGENT` when its budget runs out. Returning the last iterate would
 * be worse than refusing: it is not an approximation of the answer, it is one
 * of the two values the oscillation is bouncing between.
 */
export function inverse(from: LatLng, to: LatLng, ellipsoid: Ellipsoid = WGS84): InverseSolution {
  if (samePlace(from, to, 1e-12)) {
    return { distance: 0, initialBearing: 0, finalBearing: 0, iterations: 0 };
  }
  const { a, b, f } = ellipsoid;
  const L = toRadians(to.lon - from.lon);
  const U1 = Math.atan((1 - f) * Math.tan(toRadians(from.lat)));
  const U2 = Math.atan((1 - f) * Math.tan(toRadians(to.lat)));
  const sinU1 = Math.sin(U1);
  const cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2);
  const cosU2 = Math.cos(U2);

  let lambda = L;
  let sinLambda = 0;
  let cosLambda = 0;
  let sinSigma = 0;
  let cosSigma = 0;
  let sigma = 0;
  let cos2SigmaM = 0;
  let cosSqAlpha = 0;
  let iterations = 0;

  for (; iterations < MAX_ITERATIONS; iterations += 1) {
    sinLambda = Math.sin(lambda);
    cosLambda = Math.cos(lambda);
    const sinSigmaSq =
      cosU2 * sinLambda * (cosU2 * sinLambda) +
      (cosU1 * sinU2 - sinU1 * cosU2 * cosLambda) * (cosU1 * sinU2 - sinU1 * cosU2 * cosLambda);
    sinSigma = Math.sqrt(sinSigmaSq);
    if (sinSigma === 0) {
      // Coincident points; the guard above normally catches these.
      return { distance: 0, initialBearing: 0, finalBearing: 0, iterations };
    }
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    // On an equatorial line cosSqAlpha is zero and cos2SigmaM is undefined; the
    // series that uses it has a zero coefficient there, so zero is the right
    // substitution rather than a fudge.
    cos2SigmaM = cosSqAlpha === 0 ? 0 : cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha;
    const C = (f / 16) * cosSqAlpha * (4 + f * (4 - 3 * cosSqAlpha));
    const previous = lambda;
    lambda =
      L +
      (1 - C) *
        f *
        sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    if (Math.abs(lambda - previous) < TOLERANCE) {
      iterations += 1;
      const uSq = (cosSqAlpha * (a * a - b * b)) / (b * b);
      const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
      const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
      const deltaSigma =
        B *
        sinSigma *
        (cos2SigmaM +
          (B / 4) *
            (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
              (B / 6) *
                cos2SigmaM *
                (-3 + 4 * sinSigma * sinSigma) *
                (-3 + 4 * cos2SigmaM * cos2SigmaM)));
      const alpha1 = Math.atan2(cosU2 * sinLambda, cosU1 * sinU2 - sinU1 * cosU2 * cosLambda);
      const alpha2 = Math.atan2(cosU1 * sinLambda, -sinU1 * cosU2 + cosU1 * sinU2 * cosLambda);
      return {
        distance: b * A * (sigma - deltaSigma),
        initialBearing: normalizeBearing(toDegrees(alpha1)),
        finalBearing: normalizeBearing(toDegrees(alpha2)),
        iterations,
      };
    }
  }
  throw new GeoError(
    'NON_CONVERGENT',
    'the inverse geodesic did not converge; the positions are nearly antipodal',
    { from, to, iterations: MAX_ITERATIONS },
  );
}

/**
 * Vincenty's direct formula: where you arrive after travelling `metres` from
 * `origin` on `bearing`, and the bearing you arrive on.
 */
export function direct(
  origin: LatLng,
  bearing: number,
  metres: number,
  ellipsoid: Ellipsoid = WGS84,
): DirectSolution {
  if (!Number.isFinite(metres)) {
    throw new GeoError('MALFORMED_INPUT', 'distance must be finite', { metres });
  }
  const { a, b, f } = ellipsoid;
  const alpha1 = toRadians(normalizeBearing(bearing));
  const sinAlpha1 = Math.sin(alpha1);
  const cosAlpha1 = Math.cos(alpha1);
  const tanU1 = (1 - f) * Math.tan(toRadians(origin.lat));
  const cosU1 = 1 / Math.sqrt(1 + tanU1 * tanU1);
  const sinU1 = tanU1 * cosU1;
  const sigma1 = Math.atan2(tanU1, cosAlpha1);
  const sinAlpha = cosU1 * sinAlpha1;
  const cosSqAlpha = 1 - sinAlpha * sinAlpha;
  const uSq = (cosSqAlpha * (a * a - b * b)) / (b * b);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));

  let sigma = metres / (b * A);
  let sinSigma = 0;
  let cosSigma = 0;
  let cos2SigmaM = 0;
  let iterations = 0;
  for (; iterations < MAX_ITERATIONS; iterations += 1) {
    cos2SigmaM = Math.cos(2 * sigma1 + sigma);
    sinSigma = Math.sin(sigma);
    cosSigma = Math.cos(sigma);
    const deltaSigma =
      B *
      sinSigma *
      (cos2SigmaM +
        (B / 4) *
          (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
            (B / 6) *
              cos2SigmaM *
              (-3 + 4 * sinSigma * sinSigma) *
              (-3 + 4 * cos2SigmaM * cos2SigmaM)));
    const previous = sigma;
    sigma = metres / (b * A) + deltaSigma;
    if (Math.abs(sigma - previous) < TOLERANCE) break;
  }
  if (iterations >= MAX_ITERATIONS) {
    throw new GeoError('NON_CONVERGENT', 'the direct geodesic did not converge', {
      origin,
      bearing,
      metres,
    });
  }

  const tmp = sinU1 * sinSigma - cosU1 * cosSigma * cosAlpha1;
  const phi2 = Math.atan2(
    sinU1 * cosSigma + cosU1 * sinSigma * cosAlpha1,
    (1 - f) * Math.sqrt(sinAlpha * sinAlpha + tmp * tmp),
  );
  const lambda = Math.atan2(sinSigma * sinAlpha1, cosU1 * cosSigma - sinU1 * sinSigma * cosAlpha1);
  const C = (f / 16) * cosSqAlpha * (4 + f * (4 - 3 * cosSqAlpha));
  const L =
    lambda -
    (1 - C) *
      f *
      sinAlpha *
      (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
  const lambda2 = normalizeRadians(toRadians(origin.lon) + L);
  return {
    point: latLng(toDegrees(lambda2), toDegrees(phi2)),
    finalBearing: normalizeBearing(toDegrees(Math.atan2(sinAlpha, -tmp))),
  };
}

/** The geodesic distance in metres, discarding the bearings. */
export function geodesicDistance(from: LatLng, to: LatLng, ellipsoid: Ellipsoid = WGS84): number {
  return inverse(from, to, ellipsoid).distance;
}

/** The sum of the geodesic legs of a path, in metres. */
export function geodesicPathLength(path: readonly LatLng[], ellipsoid: Ellipsoid = WGS84): number {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += geodesicDistance(path[i - 1] as LatLng, path[i] as LatLng, ellipsoid);
  }
  return total;
}
