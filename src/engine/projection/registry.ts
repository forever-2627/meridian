import { GeoError } from '../core/errors.js';
import { WGS84 } from '../geodesy/ellipsoid.js';
import { albersEqualArea } from './albersEqualArea.js';
import { lambertConformalConic } from './lambertConformalConic.js';
import { transverseMercator } from './transverseMercator.js';
import type { Projection } from './types.js';
import { webMercator } from './webMercator.js';

/** A plate carrée: longitude and latitude used directly as plane coordinates. */
const plateCarree: Projection = {
  name: 'EPSG:4326',
  ellipsoid: WGS84,
  domain: { west: -180, south: -90, east: 180, north: 90 },
  forward(point) {
    return { x: point.lon, y: point.lat };
  },
  inverse(point) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw new GeoError('MALFORMED_INPUT', 'plane coordinates must be finite', {
        x: point.x,
        y: point.y,
      });
    }
    return { lon: point.x, lat: point.y };
  },
  distortionAt(point) {
    // Degrees are not metres, so "scale" here is relative to the equator, where
    // a degree of longitude and a degree of latitude cover nearly the same
    // ground. Away from it the parallel is compressed by cos(phi) on the globe
    // but not on the plane, so the plane stretches it by its reciprocal.
    const k = 1 / Math.cos((point.lat * Math.PI) / 180);
    const h = 1;
    const semiMajor = Math.max(h, k);
    const semiMinor = Math.min(h, k);
    return {
      scaleMeridian: h,
      scaleParallel: k,
      areaScale: k,
      maxAngularDistortion:
        (2 * Math.asin(Math.min(1, (semiMajor - semiMinor) / (semiMajor + semiMinor))) * 180) /
        Math.PI,
    };
  },
};

/** Builders for the projections that need parameters before they exist. */
const BUILDERS: Record<string, () => Projection> = {
  'EPSG:3857': () => webMercator,
  'EPSG:900913': () => webMercator,
  'EPSG:4326': () => plateCarree,
  'EPSG:32633': () =>
    transverseMercator({
      name: 'EPSG:32633',
      lon0: 15,
      k0: 0.9996,
      falseEasting: 500000,
      halfWidthDegrees: 10,
    }),
  'EPSG:2154': () =>
    lambertConformalConic({
      name: 'EPSG:2154',
      lat1: 44,
      lat2: 49,
      lat0: 46.5,
      lon0: 3,
      falseEasting: 700000,
      falseNorthing: 6600000,
    }),
  'EPSG:5070': () =>
    albersEqualArea({
      name: 'EPSG:5070',
      lat1: 29.5,
      lat2: 45.5,
      lat0: 23,
      lon0: -96,
      falseEasting: 0,
      falseNorthing: 0,
    }),
};

/** Aliases people actually type, mapped onto the canonical code. */
const ALIASES: Record<string, string> = {
  'WEB-MERCATOR': 'EPSG:3857',
  'SPHERICAL-MERCATOR': 'EPSG:3857',
  'PSEUDO-MERCATOR': 'EPSG:3857',
  WGS84: 'EPSG:4326',
  'PLATE-CARREE': 'EPSG:4326',
  CRS84: 'EPSG:4326',
  'LAMBERT-93': 'EPSG:2154',
  'CONUS-ALBERS': 'EPSG:5070',
};

const instances = new Map<string, Projection>();

/** Normalise a projection name: trim, upper-case, and resolve aliases. */
export function canonicalProjectionName(name: string): string {
  const cleaned = name.trim().toUpperCase().replace(/\s+/g, '-');
  return ALIASES[cleaned] ?? cleaned;
}

/**
 * Resolve a projection by name. Instances are cached, so the same name returns
 * the same object and a viewer can compare projections by identity.
 */
export function projectionByName(name: string): Projection {
  const canonical = canonicalProjectionName(name);
  const cached = instances.get(canonical);
  if (cached) return cached;
  const builder = BUILDERS[canonical];
  if (!builder) {
    throw new GeoError('UNKNOWN_PROJECTION', `no projection named ${name}`, {
      name,
      canonical,
      known: knownProjectionNames(),
    });
  }
  const projection = builder();
  instances.set(canonical, projection);
  return projection;
}

/** Every canonical projection name the registry can resolve. */
export function knownProjectionNames(): readonly string[] {
  return Object.keys(BUILDERS);
}

/** Every alias the registry accepts, mapped to its canonical name. */
export function projectionAliases(): Readonly<Record<string, string>> {
  return { ...ALIASES };
}

/** Register a projection under a name, replacing any previous entry. */
export function registerProjection(name: string, build: () => Projection): void {
  const canonical = canonicalProjectionName(name);
  BUILDERS[canonical] = build;
  instances.delete(canonical);
}

export { plateCarree };
