import type { Ellipsoid } from '../geodesy/ellipsoid.js';
import type { Bounds, LatLng } from '../geodesy/types.js';

/** A point on a projection plane, metres, x eastward and y northward. */
export interface PlanePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * How much a projection stretches the world at a particular position.
 *
 * A conformal projection has `scaleMeridian === scaleParallel` and
 * `maxAngularDistortion === 0` everywhere; an equal-area one has
 * `areaScale === 1` everywhere. No projection has both.
 */
export interface Distortion {
  /** Scale along the meridian, conventionally `h`. */
  readonly scaleMeridian: number;
  /** Scale along the parallel, conventionally `k`. */
  readonly scaleParallel: number;
  /** Areal scale factor. 1 means areas are preserved. */
  readonly areaScale: number;
  /** Maximum angular deformation `omega`, in degrees. 0 means conformal. */
  readonly maxAngularDistortion: number;
}

/** A map projection: a reversible mapping between the globe and a plane. */
export interface Projection {
  readonly name: string;
  readonly ellipsoid: Ellipsoid;
  /** Where `forward` is defined. Outside it, `forward` raises PROJECTION_DOMAIN. */
  readonly domain: Bounds;
  forward(point: LatLng): PlanePoint;
  inverse(point: PlanePoint): LatLng;
  /** Distortion at a position inside the domain. */
  distortionAt(point: LatLng): Distortion;
}

/** Build a plane point. */
export function planePoint(x: number, y: number): PlanePoint {
  return { x, y };
}

/** Euclidean distance between two plane points, metres. */
export function planeDistance(a: PlanePoint, b: PlanePoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Estimate distortion by differencing the projection numerically.
 *
 * A projection with closed-form derivatives should override this; it exists so
 * that every projection reports distortion even before its derivatives are
 * worked out, and so that the closed forms have something independent to be
 * checked against.
 */
export function numericDistortion(
  projection: Pick<Projection, 'forward' | 'ellipsoid'>,
  point: LatLng,
  step = 1e-6,
): Distortion {
  const { a, e2 } = projection.ellipsoid;
  const phi = (point.lat * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  const w = 1 - e2 * sinPhi * sinPhi;
  // Ground distance per degree of latitude and of longitude at this position.
  const metresPerDegLat = ((a * (1 - e2)) / (w * Math.sqrt(w))) * (Math.PI / 180);
  const metresPerDegLon = ((a / Math.sqrt(w)) * Math.cos(phi) * Math.PI) / 180;

  const north = projection.forward({ lon: point.lon, lat: point.lat + step });
  const south = projection.forward({ lon: point.lon, lat: point.lat - step });
  const east = projection.forward({ lon: point.lon + step, lat: point.lat });
  const west = projection.forward({ lon: point.lon - step, lat: point.lat });

  // Partial derivatives of plane position with respect to ground distance.
  const dxdN = (north.x - south.x) / (2 * step * metresPerDegLat);
  const dydN = (north.y - south.y) / (2 * step * metresPerDegLat);
  const dxdE = (east.x - west.x) / (2 * step * metresPerDegLon);
  const dydE = (east.y - west.y) / (2 * step * metresPerDegLon);

  const h = Math.hypot(dxdN, dydN);
  const k = Math.hypot(dxdE, dydE);
  // The Jacobian determinant is the areal scale directly, sign and all.
  const areaScale = Math.abs(dxdE * dydN - dxdN * dydE);
  // Tissot: the semi-axes of the indicatrix follow from h, k and the area.
  const sum = Math.sqrt(Math.max(0, h * h + k * k + 2 * areaScale));
  const diff = Math.sqrt(Math.max(0, h * h + k * k - 2 * areaScale));
  const semiMajor = (sum + diff) / 2;
  const semiMinor = (sum - diff) / 2;
  const omega =
    semiMajor + semiMinor === 0
      ? 0
      : (2 * Math.asin(Math.min(1, (semiMajor - semiMinor) / (semiMajor + semiMinor))) * 180) /
        Math.PI;
  return {
    scaleMeridian: h,
    scaleParallel: k,
    areaScale,
    maxAngularDistortion: omega,
  };
}
