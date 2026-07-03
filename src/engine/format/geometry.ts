import { require_ } from '../core/errors.js';

/** The seven geometry types both formats define. */
export type GeometryType =
  | 'Point'
  | 'LineString'
  | 'Polygon'
  | 'MultiPoint'
  | 'MultiLineString'
  | 'MultiPolygon'
  | 'GeometryCollection';

export const GEOMETRY_TYPES: readonly GeometryType[] = Object.freeze([
  'Point',
  'LineString',
  'Polygon',
  'MultiPoint',
  'MultiLineString',
  'MultiPolygon',
  'GeometryCollection',
]);

/** Longitude, latitude, and optionally elevation in metres. */
export type Position = readonly [number, number] | readonly [number, number, number];

export interface PointGeometry {
  readonly type: 'Point';
  readonly coordinates: Position | readonly [];
}
export interface LineStringGeometry {
  readonly type: 'LineString';
  readonly coordinates: readonly Position[];
}
export interface PolygonGeometry {
  readonly type: 'Polygon';
  readonly coordinates: readonly (readonly Position[])[];
}
export interface MultiPointGeometry {
  readonly type: 'MultiPoint';
  readonly coordinates: readonly Position[];
}
export interface MultiLineStringGeometry {
  readonly type: 'MultiLineString';
  readonly coordinates: readonly (readonly Position[])[];
}
export interface MultiPolygonGeometry {
  readonly type: 'MultiPolygon';
  readonly coordinates: readonly (readonly (readonly Position[])[])[];
}
export interface GeometryCollectionGeometry {
  readonly type: 'GeometryCollection';
  readonly geometries: readonly Geometry[];
}

export type Geometry =
  | PointGeometry
  | LineStringGeometry
  | PolygonGeometry
  | MultiPointGeometry
  | MultiLineStringGeometry
  | MultiPolygonGeometry
  | GeometryCollectionGeometry;

/** A geometry with whatever the source carried alongside it. */
export interface Feature {
  readonly type: 'Feature';
  readonly id?: string | number;
  readonly geometry: Geometry | null;
  readonly properties: Readonly<Record<string, unknown>>;
  /** Members the format does not define, kept so a round trip stays lossless. */
  readonly extra?: Readonly<Record<string, unknown>>;
}

/** Longitude and latitude bounds, west, south, east, north. */
export type BBox = readonly [number, number, number, number];

/** The coordinates of an empty geometry, shared so every empty one is alike. */
const NO_COORDINATES = Object.freeze([]) as readonly [];

export function isGeometryType(value: unknown): value is GeometryType {
  return typeof value === 'string' && (GEOMETRY_TYPES as readonly string[]).includes(value);
}

/** Whether a geometry holds no coordinates at all. Legal in both formats. */
export function isEmptyGeometry(value: Geometry): boolean {
  if (value.type === 'GeometryCollection') return value.geometries.length === 0;
  return value.coordinates.length === 0;
}

/**
 * Build a position, refusing one that is not a pair or triple of finite numbers.
 *
 * Longitude is checked for being finite and not for being within ±180. A line
 * crossing the antimeridian is commonly written with a longitude past 180, and
 * folding it here would cut the line into pieces at parse time.
 */
export function position(values: readonly number[]): Position {
  require_(
    values.length === 2 || values.length === 3,
    'MALFORMED_INPUT',
    'a position is two or three numbers',
    { length: values.length },
  );
  for (const value of values) {
    require_(
      typeof value === 'number' && Number.isFinite(value),
      'MALFORMED_INPUT',
      'every ordinate of a position must be a finite number',
      { values },
    );
  }
  const [lon, lat, elevation] = values as [number, number, number?];
  require_(Number.isFinite(lon), 'INVALID_LONGITUDE', 'longitude must be finite', { lon });
  require_(lat >= -90 && lat <= 90, 'INVALID_LATITUDE', 'latitude must be within ±90', { lat });
  return elevation === undefined
    ? (Object.freeze([lon, lat]) as Position)
    : (Object.freeze([lon, lat, elevation]) as Position);
}

/** Whether two positions are the same point, elevation included. */
export function samePosition(a: Position, b: Position): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Check a ring: closed, and long enough to enclose anything.
 *
 * Four positions is the minimum because the last repeats the first, so three
 * distinct corners take four slots. A ring of three is a line pretending.
 */
export function checkRing(ring: readonly Position[]): void {
  require_(ring.length >= 4, 'DEGENERATE_GEOMETRY', 'a ring needs at least four positions', {
    length: ring.length,
  });
  const first = ring[0] as Position;
  const last = ring[ring.length - 1] as Position;
  require_(samePosition(first, last), 'DEGENERATE_GEOMETRY', 'a ring must close on itself', {
    first,
    last,
  });
}

function frozenRings(rings: readonly (readonly Position[])[]): readonly (readonly Position[])[] {
  for (const ring of rings) checkRing(ring);
  return Object.freeze(rings.map((ring) => Object.freeze([...ring])));
}

/** Build a geometry of any type, checking what that type requires. */
export function geometry(type: GeometryType, parts: unknown): Geometry {
  switch (type) {
    case 'Point': {
      const values = parts as readonly number[];
      if (values.length === 0) return Object.freeze({ type, coordinates: NO_COORDINATES });
      return Object.freeze({ type, coordinates: position(values) });
    }
    case 'LineString':
    case 'MultiPoint': {
      const list = (parts as readonly (readonly number[])[]).map(position);
      if (type === 'LineString' && list.length > 0) {
        require_(list.length >= 2, 'DEGENERATE_GEOMETRY', 'a line needs at least two positions', {
          length: list.length,
        });
      }
      return Object.freeze({ type, coordinates: Object.freeze(list) }) as Geometry;
    }
    case 'Polygon': {
      const rings = (parts as readonly (readonly (readonly number[])[])[]).map((ring) =>
        ring.map(position),
      );
      if (rings.length === 0) return Object.freeze({ type, coordinates: NO_COORDINATES });
      return Object.freeze({ type, coordinates: frozenRings(rings) });
    }
    case 'MultiLineString': {
      const lines = (parts as readonly (readonly (readonly number[])[])[]).map((line) =>
        Object.freeze(line.map(position)),
      );
      return Object.freeze({ type, coordinates: Object.freeze(lines) });
    }
    case 'MultiPolygon': {
      const polygons = (parts as readonly (readonly (readonly (readonly number[])[])[])[]).map(
        (polygon) => frozenRings(polygon.map((ring) => ring.map(position))),
      );
      return Object.freeze({ type, coordinates: Object.freeze(polygons) });
    }
    case 'GeometryCollection': {
      const members = parts as readonly Geometry[];
      return Object.freeze({ type, geometries: Object.freeze([...members]) });
    }
    default:
      require_(false, 'UNSUPPORTED_GEOMETRY', 'unknown geometry type', { type });
  }
}

/** Every position in a geometry, in the order the format writes them. */
export function positionsOf(value: Geometry): Position[] {
  const found: Position[] = [];
  const walk = (node: Geometry): void => {
    switch (node.type) {
      case 'Point':
        if (node.coordinates.length > 0) found.push(node.coordinates as Position);
        break;
      case 'LineString':
      case 'MultiPoint':
        found.push(...node.coordinates);
        break;
      case 'Polygon':
      case 'MultiLineString':
        for (const part of node.coordinates) found.push(...part);
        break;
      case 'MultiPolygon':
        for (const polygon of node.coordinates) {
          for (const ring of polygon) found.push(...ring);
        }
        break;
      case 'GeometryCollection':
        for (const member of node.geometries) walk(member);
        break;
    }
  };
  walk(value);
  return found;
}

/**
 * The bounds of a geometry, or null when it holds nothing.
 *
 * Longitudes are taken as written, so a geometry drawn past the antimeridian
 * gives a box whose east exceeds 180. That is the honest reading of what is
 * there; folding it would give a box spanning the whole world instead.
 */
export function bboxOf(value: Geometry): BBox | null {
  const positions = positionsOf(value);
  if (positions.length === 0) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of positions) {
    if (lon < west) west = lon;
    if (lon > east) east = lon;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return Object.freeze([west, south, east, north]) as BBox;
}

/** How many positions a geometry holds. */
export function positionCount(value: Geometry): number {
  return positionsOf(value).length;
}

/** Whether every position in a geometry carries an elevation. */
export function hasElevation(value: Geometry): boolean {
  const positions = positionsOf(value);
  return positions.length > 0 && positions.every((p) => p.length === 3);
}
