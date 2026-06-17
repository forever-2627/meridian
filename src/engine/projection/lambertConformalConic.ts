import { GeoError } from '../core/errors.js';
import { normalizeLongitude, toDegrees, toRadians } from '../core/units.js';
import { WGS84, type Ellipsoid } from '../geodesy/ellipsoid.js';
import { bounds, latLng, type LatLng } from '../geodesy/types.js';
import { planePoint, type Distortion, type PlanePoint, type Projection } from './types.js';

/** Parameters that define a Lambert conformal conic. */
export interface LambertConformalConicParams {
  readonly name?: string;
  readonly ellipsoid?: Ellipsoid;
  /** First standard parallel, degrees. */
  readonly lat1: number;
  /** Second standard parallel, degrees. Equal to `lat1` for the tangent case. */
  readonly lat2?: number;
  /** Longitude of origin, degrees. */
  readonly lon0: number;
  /** Latitude of origin, degrees. */
  readonly lat0?: number;
  readonly falseEasting?: number;
  readonly falseNorthing?: number;
}

/**
 * The isometric-latitude helper `t`, which is `tan(pi/4 - phi/2)` corrected for
 * eccentricity. Both conformal conics are written in terms of it.
 */
function tFor(phi: number, e: number): number {
  const sinPhi = Math.sin(phi);
  return Math.tan(Math.PI / 4 - phi / 2) / ((1 - e * sinPhi) / (1 + e * sinPhi)) ** (e / 2);
}

/** The parallel-radius helper `m`, the scaled radius of a parallel. */
function mFor(phi: number, e2: number): number {
  const sinPhi = Math.sin(phi);
  return Math.cos(phi) / Math.sqrt(1 - e2 * sinPhi * sinPhi);
}

/**
 * Lambert conformal conic: conformal, with two standard parallels where scale is
 * exactly 1. The usual choice for a mid-latitude region wider than it is tall.
 */
export function lambertConformalConic(params: LambertConformalConicParams): Projection {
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
    // Equal and opposite parallels put the cone's apex at infinity: the cone
    // degenerates into a cylinder and n is zero, so rho is a division by zero.
    throw new GeoError('MALFORMED_INPUT', 'standard parallels may not be equal and opposite', {
      lat1,
      lat2,
    });
  }

  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const m1 = mFor(phi1, e2);
  const m2 = mFor(phi2, e2);
  const t1 = tFor(phi1, e);
  const t2 = tFor(phi2, e);

  // With coincident parallels the ratio below is 0/0; the limit is sin(phi1),
  // which is the tangent-cone case rather than a special-cased fallback.
  const n = Math.abs(phi1 - phi2) < 1e-12 ? Math.sin(phi1) : Math.log(m1 / m2) / Math.log(t1 / t2);
  const F = m1 / (n * t1 ** n);
  const t0 = tFor(toRadians(lat0), e);
  const rho0 = a * F * t0 ** n;

  // The cone opens away from one pole; that pole is at infinite radius.
  const excludedPole = n > 0 ? -90 : 90;

  const projection: Projection = {
    name: params.name ?? `LCC(${lat1},${lat2})`,
    ellipsoid,
    domain: bounds(-180, n > 0 ? -89.9 : -90, 180, n > 0 ? 90 : 89.9),

    forward(point: LatLng): PlanePoint {
      if (Math.abs(point.lat - excludedPole) < 1e-9) {
        throw new GeoError('PROJECTION_DOMAIN', 'the pole opposite the cone apex is at infinity', {
          lat: point.lat,
        });
      }
      const phi = toRadians(point.lat);
      const rho = a * F * tFor(phi, e) ** n;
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
      const rho = Math.sign(n) * Math.hypot(x, y);
      const theta = rho === 0 ? 0 : Math.atan2(Math.sign(n) * x, Math.sign(n) * y);
      const t = rho === 0 ? 0 : (rho / (a * F)) ** (1 / n);
      // Invert t by Newton on the isometric latitude, which converges in a few
      // steps and is exact rather than a truncated series.
      let phi = Math.PI / 2 - 2 * Math.atan(t);
      if (t !== 0) {
        for (let i = 0; i < 30; i += 1) {
          const sinPhi = Math.sin(phi);
          const residual = tFor(phi, e) - t;
          // dt/dphi = -t * (sec(phi) + e2 cos(phi) / (1 - e2 sin^2 phi)),
          // obtained by differentiating ln t rather than t itself.
          const cosPhi = Math.cos(phi);
          const derivative =
            -tFor(phi, e) * (1 / cosPhi + (e2 * cosPhi) / (1 - e2 * sinPhi * sinPhi));
          const step = residual / derivative;
          phi -= step;
          if (Math.abs(step) < 1e-15) break;
        }
      } else {
        phi = (Math.sign(n) * Math.PI) / 2;
      }
      return latLng(lon0 + toDegrees(theta / n), toDegrees(phi));
    },

    distortionAt(point: LatLng): Distortion {
      // Closed form: for a conformal conic the scale factor is m at the standard
      // parallels' cone, evaluated at this latitude.
      const phi = toRadians(point.lat);
      const k = (n * a * F * tFor(phi, e) ** n) / (a * mFor(phi, e2));
      return {
        scaleMeridian: k,
        scaleParallel: k,
        areaScale: k * k,
        maxAngularDistortion: 0,
      };
    },
  };
  return projection;
}
