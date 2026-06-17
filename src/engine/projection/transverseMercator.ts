import { GeoError } from '../core/errors.js';
import { normalizeLongitude, toDegrees, toRadians } from '../core/units.js';
import { WGS84, type Ellipsoid } from '../geodesy/ellipsoid.js';
import { bounds, latLng, type LatLng } from '../geodesy/types.js';
import {
  numericDistortion,
  planePoint,
  type Distortion,
  type PlanePoint,
  type Projection,
} from './types.js';

/** Everything that distinguishes one transverse Mercator from another. */
export interface TransverseMercatorParams {
  readonly name?: string;
  readonly ellipsoid?: Ellipsoid;
  /** Central meridian, degrees. */
  readonly lon0: number;
  /** Latitude of origin, degrees. Zero for UTM. */
  readonly lat0?: number;
  /** Scale factor on the central meridian. */
  readonly k0?: number;
  readonly falseEasting?: number;
  readonly falseNorthing?: number;
  /** How far either side of the central meridian the projection is offered. */
  readonly halfWidthDegrees?: number;
}

/** Krüger series coefficients, computed once per ellipsoid. */
interface Series {
  readonly A: number;
  readonly alpha: readonly number[];
  readonly beta: readonly number[];
}

const seriesCache = new Map<string, Series>();

/**
 * Krüger's series to sixth order in the third flattening. Sub-millimetre out to
 * about 4 degrees either side of the central meridian, degrading gracefully
 * rather than diverging beyond it.
 */
function seriesFor(ellipsoid: Ellipsoid): Series {
  const cached = seriesCache.get(ellipsoid.name);
  if (cached) return cached;
  const n = ellipsoid.f / (2 - ellipsoid.f);
  const n2 = n * n;
  const n3 = n2 * n;
  const n4 = n3 * n;
  const n5 = n4 * n;
  const n6 = n5 * n;
  const A = (ellipsoid.a / (1 + n)) * (1 + n2 / 4 + n4 / 64 + n6 / 256);
  const alpha = [
    n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180 - (127 * n5) / 288,
    (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440 + (281 * n5) / 630,
    (61 * n3) / 240 - (103 * n4) / 140 + (15061 * n5) / 26880,
    (49561 * n4) / 161280 - (179 * n5) / 168,
    (34729 * n5) / 80640,
  ];
  const beta = [
    n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360 - (81 * n5) / 512,
    n2 / 48 + n3 / 15 - (437 * n4) / 1440 + (46 * n5) / 105,
    (17 * n3) / 480 - (37 * n4) / 840 - (209 * n5) / 4480,
    (4397 * n4) / 161280 - (11 * n5) / 504,
    (4583 * n5) / 161280,
  ];
  const series: Series = { A, alpha, beta };
  seriesCache.set(ellipsoid.name, series);
  return series;
}

/** Build a transverse Mercator projection from its parameters. */
export function transverseMercator(params: TransverseMercatorParams): Projection {
  const ellipsoid = params.ellipsoid ?? WGS84;
  const lon0 = normalizeLongitude(params.lon0);
  const lat0 = params.lat0 ?? 0;
  const k0 = params.k0 ?? 0.9996;
  const falseEasting = params.falseEasting ?? 0;
  const falseNorthing = params.falseNorthing ?? 0;
  const halfWidth = params.halfWidthDegrees ?? 6;
  const { A, alpha, beta } = seriesFor(ellipsoid);
  const e = Math.sqrt(ellipsoid.e2);

  /**
   * The Kruger series evaluated at a position, before scale and the false
   * origin are applied. The forward map and the latitude-of-origin offset both
   * go through here, so the offset cannot drift out of step with the projection
   * it is meant to shift.
   */
  function core(latDegrees: number, dLonDegrees: number): { xi: number; eta: number } {
    const phi = toRadians(latDegrees);
    const lambda = toRadians(dLonDegrees);
    const t = Math.sinh(e * Math.atanh(e * Math.sin(phi)));
    const tanPhiPrime =
      Math.tan(phi) * Math.sqrt(1 + t * t) - t * Math.sqrt(1 + Math.tan(phi) ** 2);
    const xiPrime = Math.atan2(tanPhiPrime, Math.cos(lambda));
    const etaPrime = Math.asinh(Math.sin(lambda) / Math.hypot(tanPhiPrime, Math.cos(lambda)));
    let xi = xiPrime;
    let eta = etaPrime;
    for (let j = 0; j < alpha.length; j += 1) {
      const k = 2 * (j + 1);
      xi += (alpha[j] as number) * Math.sin(k * xiPrime) * Math.cosh(k * etaPrime);
      eta += (alpha[j] as number) * Math.cos(k * xiPrime) * Math.sinh(k * etaPrime);
    }
    return { xi, eta };
  }

  // Northing offset so that lat0 maps to the false northing rather than to zero.
  const originNorthing = lat0 === 0 ? 0 : k0 * A * core(lat0, 0).xi;

  const projection: Projection = {
    name: params.name ?? `TM(${lon0})`,
    ellipsoid,
    domain: bounds(lon0 - halfWidth, -80, lon0 + halfWidth, 84),

    forward(point: LatLng): PlanePoint {
      const dLon = normalizeLongitude(point.lon - lon0);
      if (Math.abs(dLon) > halfWidth + 1e-9) {
        throw new GeoError('PROJECTION_DOMAIN', 'position lies outside this zone', {
          lon: point.lon,
          lon0,
          halfWidth,
        });
      }
      const { xi, eta } = core(point.lat, dLon);
      return planePoint(falseEasting + k0 * A * eta, falseNorthing + k0 * A * xi - originNorthing);
    },

    inverse(point: PlanePoint): LatLng {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        throw new GeoError('MALFORMED_INPUT', 'plane coordinates must be finite', {
          x: point.x,
          y: point.y,
        });
      }
      const xi = (point.y - falseNorthing + originNorthing) / (k0 * A);
      const eta = (point.x - falseEasting) / (k0 * A);
      let xiPrime = xi;
      let etaPrime = eta;
      for (let j = 0; j < beta.length; j += 1) {
        const k = 2 * (j + 1);
        xiPrime -= (beta[j] as number) * Math.sin(k * xi) * Math.cosh(k * eta);
        etaPrime -= (beta[j] as number) * Math.cos(k * xi) * Math.sinh(k * eta);
      }
      const chi = Math.asin(Math.min(1, Math.max(-1, Math.sin(xiPrime) / Math.cosh(etaPrime))));
      // chi is the conformal latitude. Recovering the geodetic latitude from it
      // means solving
      //     psi = atanh(sin phi) - e * atanh(e sin phi)
      // for phi, where psi is the isometric latitude that chi already fixes.
      // Newton on that residual converges in three or four steps for any real
      // ellipsoid, and unlike a series it is exact rather than truncated.
      const psi = Math.atanh(Math.min(1 - 1e-15, Math.max(-1 + 1e-15, Math.sin(chi))));
      let phi = Math.asin(Math.tanh(psi));
      for (let i = 0; i < 30; i += 1) {
        const sinPhi = Math.sin(phi);
        const cosPhi = Math.cos(phi);
        if (cosPhi === 0) break;
        const residual = Math.atanh(sinPhi) - e * Math.atanh(e * sinPhi) - psi;
        const derivative =
          1 / cosPhi - (ellipsoid.e2 * cosPhi) / (1 - ellipsoid.e2 * sinPhi * sinPhi);
        const step = residual / derivative;
        phi -= step;
        if (Math.abs(step) < 1e-15) break;
      }
      const lambda = Math.atan2(Math.sinh(etaPrime), Math.cos(xiPrime));
      return latLng(lon0 + toDegrees(lambda), toDegrees(phi));
    },

    distortionAt(point: LatLng): Distortion {
      const d = numericDistortion(projection, point);
      // Transverse Mercator is conformal, so report the mean of the two numeric
      // scale factors in both slots rather than their small numeric difference.
      const mean = (d.scaleMeridian + d.scaleParallel) / 2;
      return {
        scaleMeridian: mean,
        scaleParallel: mean,
        areaScale: mean * mean,
        maxAngularDistortion: 0,
      };
    },
  };
  return projection;
}
