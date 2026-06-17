import { GeoError } from '../core/errors.js';
import { normalizeLongitude, toDegrees, toRadians } from '../core/units.js';
import { WGS84, type Ellipsoid } from '../geodesy/ellipsoid.js';
import { bounds, latLng, type LatLng } from '../geodesy/types.js';
import { planePoint, type Distortion, type PlanePoint, type Projection } from './types.js';

/** Parameters that define an Albers equal-area conic. */
export interface AlbersEqualAreaParams {
  readonly name?: string;
  readonly ellipsoid?: Ellipsoid;
  readonly lat1: number;
  readonly lat2?: number;
  readonly lon0: number;
  readonly lat0?: number;
  readonly falseEasting?: number;
  readonly falseNorthing?: number;
}

/**
 * The authalic quantity `q`: twice the area of the zone from the equator to
 * `phi`, divided by the semi-major axis squared. Equal-area projections are
 * written in terms of it because it is exactly the quantity they preserve.
 */
export function authalicQ(phi: number, e: number): number {
  const sinPhi = Math.sin(phi);
  if (e === 0) return 2 * sinPhi;
  const esin = e * sinPhi;
  return (
    (1 - e * e) * (sinPhi / (1 - esin * esin) - (1 / (2 * e)) * Math.log((1 - esin) / (1 + esin)))
  );
}

/**
 * Albers equal-area conic. Areas are preserved exactly, everywhere; shapes are
 * not. Use it whenever areas on the sheet have to be comparable.
 */
export function albersEqualArea(params: AlbersEqualAreaParams): Projection {
  const ellipsoid = params.ellipsoid ?? WGS84;
  const { a, e2 } = ellipsoid;
  const e = Math.sqrt(e2);
  const lat1 = params.lat1;
  const lat2 = params.lat2 ?? params.lat1;
  const lon0 = normalizeLongitude(params.lon0);
  const lat0 = params.lat0 ?? 0;
  const falseEasting = params.falseEasting ?? 0;
  const falseNorthing = params.falseNorthing ?? 0;

  if (Math.abs(lat1) > 90 || Math.abs(lat2) > 90) {
    throw new GeoError('MALFORMED_INPUT', 'a standard parallel must lie in [-90, 90]', {
      lat1,
      lat2,
    });
  }
  if (Math.abs(lat1 + lat2) < 1e-12) {
    throw new GeoError('MALFORMED_INPUT', 'standard parallels may not be equal and opposite', {
      lat1,
      lat2,
    });
  }

  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const m = (phi: number) => Math.cos(phi) / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const m1 = m(phi1);
  const m2 = m(phi2);
  const q1 = authalicQ(phi1, e);
  const q2 = authalicQ(phi2, e);
  const qPole = authalicQ(Math.PI / 2, e);

  const n = Math.abs(phi1 - phi2) < 1e-12 ? Math.sin(phi1) : (m1 * m1 - m2 * m2) / (q2 - q1);
  const C = m1 * m1 + n * q1;
  const q0 = authalicQ(toRadians(lat0), e);
  const rho0 = (a * Math.sqrt(Math.max(0, C - n * q0))) / n;

  const projection: Projection = {
    name: params.name ?? `AEA(${lat1},${lat2})`,
    ellipsoid,
    domain: bounds(-180, -90, 180, 90),

    forward(point: LatLng): PlanePoint {
      const phi = toRadians(point.lat);
      const radicand = C - n * authalicQ(phi, e);
      if (radicand < 0) {
        throw new GeoError('PROJECTION_DOMAIN', 'position lies beyond the cone', {
          lat: point.lat,
        });
      }
      const rho = (a * Math.sqrt(radicand)) / n;
      const theta = n * toRadians(normalizeLongitude(point.lon - lon0));
      return planePoint(
        falseEasting + rho * Math.sin(theta),
        falseNorthing + rho0 - rho * Math.cos(theta),
      );
    },

    inverse(point: PlanePoint): LatLng {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        throw new GeoError('MALFORMED_INPUT', 'plane coordinates must be finite', {
          x: point.x,
          y: point.y,
        });
      }
      const x = point.x - falseEasting;
      const y = rho0 - (point.y - falseNorthing);
      const rho = Math.hypot(x, y);
      const theta = rho === 0 ? 0 : Math.atan2(Math.sign(n) * x, Math.sign(n) * y);
      const q = (C - (rho * rho * n * n) / (a * a)) / n;
      // q saturates at the pole; clamping keeps the inverse total rather than
      // returning NaN just outside the representable range.
      const clamped = Math.min(qPole, Math.max(-qPole, q));
      // Invert q by Newton, which is exact where the classical series is
      // truncated.
      let phi = Math.asin(Math.min(1, Math.max(-1, clamped / 2)));
      for (let i = 0; i < 40; i += 1) {
        const sinPhi = Math.sin(phi);
        const cosPhi = Math.cos(phi);
        if (Math.abs(cosPhi) < 1e-15) break;
        const residual = authalicQ(phi, e) - clamped;
        // dq/dphi = 2(1 - e2) cos(phi) / (1 - e2 sin^2 phi)^2. The factor of two
        // is not cosmetic: without it each Newton step is twice as long as it
        // should be, which puts the iteration map's derivative at -1 — exactly
        // the boundary where it stops converging and starts oscillating.
        const derivative = (2 * (1 - e2) * cosPhi) / (1 - e2 * sinPhi * sinPhi) ** 2;
        const step = residual / derivative;
        phi -= step;
        if (Math.abs(step) < 1e-15) break;
      }
      phi = Math.min(Math.PI / 2, Math.max(-Math.PI / 2, phi));
      return latLng(lon0 + toDegrees(theta / n), toDegrees(phi));
    },

    distortionAt(point: LatLng): Distortion {
      const phi = toRadians(point.lat);
      const rho = (a * Math.sqrt(Math.max(0, C - n * authalicQ(phi, e)))) / n;
      // For an equal-area conic the parallel scale is rho*n over the true
      // parallel radius, and the meridian scale is its reciprocal exactly. That
      // reciprocity is what makes the area scale identically one.
      const k = (rho * n) / (a * m(phi));
      const h = 1 / k;
      const semiMajor = Math.max(h, k);
      const semiMinor = Math.min(h, k);
      const omega =
        (2 * Math.asin(Math.min(1, (semiMajor - semiMinor) / (semiMajor + semiMinor))) * 180) /
        Math.PI;
      return {
        scaleMeridian: h,
        scaleParallel: k,
        areaScale: 1,
        maxAngularDistortion: omega,
      };
    },
  };
  return projection;
}
