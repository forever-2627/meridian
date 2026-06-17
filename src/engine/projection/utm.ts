import { GeoError } from '../core/errors.js';
import { normalizeLongitude } from '../core/units.js';
import { WGS84, type Ellipsoid } from '../geodesy/ellipsoid.js';
import type { LatLng } from '../geodesy/types.js';
import { transverseMercator } from './transverseMercator.js';
import type { Projection } from './types.js';

/** Southernmost and northernmost latitudes UTM covers. */
export const UTM_MIN_LATITUDE = -80;
export const UTM_MAX_LATITUDE = 84;

/** A UTM zone: a number from 1 to 60 and a hemisphere. */
export interface UtmZone {
  readonly number: number;
  readonly north: boolean;
}

/** The central meridian of a zone, degrees. */
export function zoneCentralMeridian(zoneNumber: number): number {
  if (!Number.isInteger(zoneNumber) || zoneNumber < 1 || zoneNumber > 60) {
    throw new GeoError('MALFORMED_INPUT', 'a UTM zone number runs from 1 to 60', { zoneNumber });
  }
  return (zoneNumber - 1) * 6 - 180 + 3;
}

/**
 * The zone a position falls in.
 *
 * The plain rule is `floor((lon + 180) / 6) + 1`. Two documented exceptions
 * override it, and they are not decoration: a library that ignores them puts
 * real places in the wrong zone, which is a correctness bug rather than a
 * rounding difference.
 *
 * - South-west Norway: zone 32 is widened westward to cover 3°E–12°E between
 *   56°N and 64°N, so that Bergen and the coast sit in one zone rather than
 *   being split down the middle.
 * - Svalbard: between 72°N and 84°N the zones are 12° wide instead of 6°, so
 *   zones 32, 34 and 36 do not exist there and 31, 33, 35 and 37 take their
 *   place.
 */
export function utmZone(point: LatLng): UtmZone {
  const lat = point.lat;
  if (lat < UTM_MIN_LATITUDE || lat > UTM_MAX_LATITUDE) {
    throw new GeoError('PROJECTION_DOMAIN', 'UTM covers 80S to 84N only', { lat });
  }
  const lon = normalizeLongitude(point.lon);
  let number = Math.floor((lon + 180) / 6) + 1;
  if (number === 61) number = 60; // lon exactly 180 after folding cannot occur, but be safe

  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) {
    number = 32;
  } else if (lat >= 72 && lat < 84) {
    if (lon >= 0 && lon < 9) number = 31;
    else if (lon >= 9 && lon < 21) number = 33;
    else if (lon >= 21 && lon < 33) number = 35;
    else if (lon >= 33 && lon < 42) number = 37;
  }
  return { number, north: lat >= 0 };
}

/** The MGRS latitude band letter for a position: C through X, omitting I and O. */
export function latitudeBand(point: LatLng): string {
  const lat = point.lat;
  if (lat < UTM_MIN_LATITUDE || lat > UTM_MAX_LATITUDE) {
    throw new GeoError('PROJECTION_DOMAIN', 'UTM covers 80S to 84N only', { lat });
  }
  // Band X is twelve degrees tall rather than eight, absorbing what would have
  // been the missing band above it.
  if (lat >= 72) return 'X';
  const bands = 'CDEFGHJKLMNPQRSTUVW';
  const index = Math.floor((lat + 80) / 8);
  return bands.charAt(Math.min(index, bands.length - 1));
}

/** A zone rendered the conventional way, `33N` or `32T` with the band. */
export function formatZone(zone: UtmZone): string {
  return `${zone.number}${zone.north ? 'N' : 'S'}`;
}

const projectionCache = new Map<string, Projection>();

/** The projection for a given zone. */
export function utmProjection(zone: UtmZone, ellipsoid: Ellipsoid = WGS84): Projection {
  const key = `${zone.number}:${zone.north ? 'N' : 'S'}:${ellipsoid.name}`;
  const cached = projectionCache.get(key);
  if (cached) return cached;
  const projection = transverseMercator({
    name: `UTM${formatZone(zone)}`,
    ellipsoid,
    lon0: zoneCentralMeridian(zone.number),
    lat0: 0,
    k0: 0.9996,
    falseEasting: 500000,
    falseNorthing: zone.north ? 0 : 10000000,
    // Wide enough that the Norway and Svalbard exceptions still project, since
    // those put positions well outside the nominal three degrees.
    halfWidthDegrees: 10,
  });
  projectionCache.set(key, projection);
  return projection;
}

/** A position projected into whichever zone it falls in. */
export interface UtmCoordinate {
  readonly zone: UtmZone;
  readonly band: string;
  readonly easting: number;
  readonly northing: number;
}

/** Project a position into its own UTM zone. */
export function toUtm(point: LatLng, ellipsoid: Ellipsoid = WGS84): UtmCoordinate {
  const zone = utmZone(point);
  const plane = utmProjection(zone, ellipsoid).forward(point);
  return {
    zone,
    band: latitudeBand(point),
    easting: plane.x,
    northing: plane.y,
  };
}

/** Recover a position from a UTM coordinate. */
export function fromUtm(coordinate: UtmCoordinate, ellipsoid: Ellipsoid = WGS84): LatLng {
  return utmProjection(coordinate.zone, ellipsoid).inverse({
    x: coordinate.easting,
    y: coordinate.northing,
  });
}
