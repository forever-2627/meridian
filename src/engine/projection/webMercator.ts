import { WEB_MERCATOR_MAX_LATITUDE } from '../core/constants.js';
import { GeoError } from '../core/errors.js';
import { toDegrees, toRadians } from '../core/units.js';
import { WGS84 } from '../geodesy/ellipsoid.js';
import { bounds, latLng, type LatLng } from '../geodesy/types.js';
import { planePoint, type Distortion, type PlanePoint, type Projection } from './types.js';

/** The radius Web Mercator is defined against: the WGS 84 semi-major axis. */
const R = WGS84.a;

/**
 * Web Mercator, the projection every tiled basemap is drawn in.
 *
 * It applies the *spherical* Mercator formulae to *ellipsoidal* latitudes. That
 * is not a coherent projection — the result is conformal nowhere, and its scale
 * factors differ from true Mercator's by up to a part in three hundred — but it
 * is what the tile schemes are defined against, and agreeing with them is the
 * entire point. Do not "fix" it.
 */
export const webMercator: Projection = {
  name: 'EPSG:3857',
  ellipsoid: WGS84,
  domain: bounds(-180, -WEB_MERCATOR_MAX_LATITUDE, 180, WEB_MERCATOR_MAX_LATITUDE),

  forward(point: LatLng): PlanePoint {
    if (Math.abs(point.lat) > WEB_MERCATOR_MAX_LATITUDE + 1e-9) {
      throw new GeoError('PROJECTION_DOMAIN', 'latitude lies outside the Web Mercator domain', {
        lat: point.lat,
        limit: WEB_MERCATOR_MAX_LATITUDE,
      });
    }
    // Longitude is projected as given rather than folded. The plane repeats
    // every 2 * extent, and a viewer that draws world copies either side of the
    // antimeridian needs the continuation; a caller wanting one world folds the
    // position before calling.
    //
    // y is R * asinh(tan(phi)), which is the same function as
    // R * ln(tan(pi/4 + phi/2)) and is better conditioned near the equator,
    // where tan(pi/4) is not representable and the logarithm of it is not zero.
    return planePoint(R * toRadians(point.lon), R * Math.asinh(Math.tan(toRadians(point.lat))));
  },

  inverse(point: PlanePoint): LatLng {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new GeoError('MALFORMED_INPUT', 'plane coordinates must be finite', {
        x: point.x,
        y: point.y,
      });
    }
    return latLng(toDegrees(point.x / R), toDegrees(Math.atan(Math.sinh(point.y / R))));
  },

  distortionAt(point: LatLng): Distortion {
    // Closed form: Mercator's scale factor is the secant of the latitude, and it
    // is the same in both directions, which is what makes the sphere's version
    // conformal.
    const k = 1 / Math.cos(toRadians(point.lat));
    return {
      scaleMeridian: k,
      scaleParallel: k,
      areaScale: k * k,
      maxAngularDistortion: 0,
    };
  },
};

/**
 * Clamp a latitude to the Web Mercator domain instead of refusing it. The
 * viewer does this when a drag runs past the edge of the world.
 */
export function clampToWebMercator(lat: number): number {
  return Math.min(WEB_MERCATOR_MAX_LATITUDE, Math.max(-WEB_MERCATOR_MAX_LATITUDE, lat));
}
