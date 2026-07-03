import { require_ } from '../core/errors.js';
import {
  bboxOf,
  geometry as buildGeometry,
  isGeometryType,
  type BBox,
  type Feature,
  type Geometry,
  type GeometryType,
  type Position,
} from './geometry.js';

/** Members the format defines on a feature, which are read rather than kept aside. */
const KNOWN_FEATURE_MEMBERS = new Set(['type', 'id', 'geometry', 'properties', 'bbox']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readPositionList(value: unknown, what: string): readonly number[][] {
  require_(Array.isArray(value), 'MALFORMED_INPUT', `${what} must be an array of positions`, {});
  return value.map((entry) => {
    require_(Array.isArray(entry), 'MALFORMED_INPUT', `${what} must hold positions`, { entry });
    return entry as number[];
  });
}

function readRingList(value: unknown, what: string): readonly (readonly number[][])[] {
  require_(Array.isArray(value), 'MALFORMED_INPUT', `${what} must be an array`, {});
  return value.map((entry) => readPositionList(entry, what));
}

/**
 * Read the `coordinates` member for a type.
 *
 * The checks run outermost first — is it an array, does it hold arrays, are
 * those positions — because each assumes the one before it passed. Reporting
 * that a ring is not closed for a value that is not even an array sends the
 * reader looking in the wrong place.
 */
function readCoordinates(type: GeometryType, raw: unknown): Geometry {
  switch (type) {
    case 'Point': {
      require_(Array.isArray(raw), 'MALFORMED_INPUT', 'a point needs a coordinates array', {});
      return buildGeometry(type, raw as number[]);
    }
    case 'LineString':
    case 'MultiPoint':
      return buildGeometry(type, readPositionList(raw, type));
    case 'Polygon':
    case 'MultiLineString':
      return buildGeometry(type, readRingList(raw, type));
    case 'MultiPolygon': {
      require_(Array.isArray(raw), 'MALFORMED_INPUT', 'a multi polygon needs an array', {});
      return buildGeometry(
        type,
        raw.map((polygon) => readRingList(polygon, type)),
      );
    }
    default:
      require_(false, 'UNSUPPORTED_GEOMETRY', 'this type carries geometries, not coordinates', {
        type,
      });
  }
}

/** Read one geometry object, refusing anything the format does not define. */
export function readGeometry(raw: unknown): Geometry {
  require_(isObject(raw), 'MALFORMED_INPUT', 'a geometry must be an object', { raw });
  const type = raw['type'];
  require_(isGeometryType(type), 'UNSUPPORTED_GEOMETRY', 'unknown geometry type', { type });
  if (type === 'GeometryCollection') {
    const members = raw['geometries'];
    require_(
      Array.isArray(members),
      'MALFORMED_INPUT',
      'a collection needs a geometries array',
      {},
    );
    return buildGeometry(type, members.map(readGeometry));
  }
  require_('coordinates' in raw, 'MALFORMED_INPUT', 'this type needs a coordinates member', {
    type,
  });
  return readCoordinates(type, raw['coordinates']);
}

/**
 * Check a stated bounding box against the geometry it is stated for.
 *
 * A disagreement is an error and not a correction. A wrong box almost always
 * means the coordinates were edited and the box was not, and recomputing it
 * quietly turns evidence of a stale file into silence.
 */
function checkBBox(stated: unknown, value: Geometry | null): void {
  if (stated === undefined) return;
  require_(
    Array.isArray(stated) && (stated.length === 4 || stated.length === 6),
    'MALFORMED_INPUT',
    'a bounding box is four numbers, or six with elevation',
    { stated },
  );
  if (value === null) return;
  const actual = bboxOf(value);
  if (actual === null) return;
  const flat = stated.length === 4 ? stated : [stated[0], stated[1], stated[3], stated[4]];
  for (let i = 0; i < 4; i += 1) {
    require_(
      Math.abs((flat[i] as number) - (actual[i] as number)) <= 1e-9,
      'MALFORMED_INPUT',
      'the stated bounding box does not match the geometry',
      { stated: flat, actual },
    );
  }
}

function readFeature(raw: Record<string, unknown>): Feature {
  const rawGeometry = raw['geometry'];
  const value =
    rawGeometry === null || rawGeometry === undefined ? null : readGeometry(rawGeometry);
  checkBBox(raw['bbox'], value);

  const rawProperties = raw['properties'];
  require_(
    rawProperties === null || rawProperties === undefined || isObject(rawProperties),
    'MALFORMED_INPUT',
    'properties must be an object or null',
    { rawProperties },
  );
  const id = raw['id'];
  require_(
    id === undefined || typeof id === 'string' || typeof id === 'number',
    'MALFORMED_INPUT',
    'a feature id must be a string or a number',
    { id },
  );

  const extra: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(raw)) {
    if (!KNOWN_FEATURE_MEMBERS.has(key)) extra[key] = member;
  }

  const feature: Feature = {
    type: 'Feature',
    geometry: value,
    properties: Object.freeze({ ...((rawProperties as Record<string, unknown>) ?? {}) }),
    ...(id === undefined ? {} : { id }),
    ...(Object.keys(extra).length === 0 ? {} : { extra: Object.freeze(extra) }),
  };
  return Object.freeze(feature);
}

/**
 * Read a feature, a collection or a bare geometry, and always give back a list.
 *
 * A bare geometry becomes one feature with no properties, which is what lets a
 * caller treat every source alike instead of branching on what arrived.
 */
export function parseGeoJSON(raw: unknown): readonly Feature[] {
  require_(isObject(raw), 'MALFORMED_INPUT', 'the document must be an object', { raw });
  const type = raw['type'];
  require_(typeof type === 'string', 'MALFORMED_INPUT', 'the document needs a type', { type });

  if (type === 'FeatureCollection') {
    const members = raw['features'];
    require_(Array.isArray(members), 'MALFORMED_INPUT', 'a collection needs a features array', {});
    return Object.freeze(
      members.map((member) => {
        require_(isObject(member), 'MALFORMED_INPUT', 'a collection holds features', { member });
        require_(member['type'] === 'Feature', 'MALFORMED_INPUT', 'a collection holds features', {
          type: member['type'],
        });
        return readFeature(member);
      }),
    );
  }
  if (type === 'Feature') return Object.freeze([readFeature(raw)]);
  return Object.freeze([
    Object.freeze({
      type: 'Feature' as const,
      geometry: readGeometry(raw),
      properties: Object.freeze({}),
    }),
  ]);
}

/** Read a document from its text, reporting a syntax error as a malformed input. */
export function parseGeoJSONText(text: string): readonly Feature[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    require_(false, 'MALFORMED_INPUT', 'the document is not valid JSON', {
      reason: (error as Error).message,
    });
  }
  return parseGeoJSON(parsed);
}

export const DEFAULT_PRECISION = 7;

/**
 * Round half away from zero at a stated number of decimal places.
 *
 * `Math.round` rounds half up, which sends -0.5 to -0 and breaks the symmetry
 * either side of zero — a boundary that a coordinate crosses constantly.
 */
export function roundOrdinate(value: number, precision: number): number {
  require_(
    Number.isInteger(precision) && precision >= 0 && precision <= 15,
    'MALFORMED_INPUT',
    'precision must be a whole number of places between 0 and 15',
    { precision },
  );
  const scale = 10 ** precision;
  const scaled = value * scale;
  const rounded = scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
  // The division alone can land a hair off the decimal it should be exactly on,
  // and the parse of the shortest representation puts it back.
  return Number((rounded / scale).toFixed(precision));
}

function roundPosition(value: Position, precision: number): Position {
  return value.map((ordinate) => roundOrdinate(ordinate, precision)) as unknown as Position;
}

/** The same geometry with every ordinate rounded to a stated precision. */
export function roundGeometry(value: Geometry, precision = DEFAULT_PRECISION): Geometry {
  switch (value.type) {
    case 'Point':
      return value.coordinates.length === 0
        ? value
        : Object.freeze({
            type: 'Point' as const,
            coordinates: roundPosition(value.coordinates as Position, precision),
          });
    case 'LineString':
    case 'MultiPoint':
      return Object.freeze({
        type: value.type,
        coordinates: Object.freeze(value.coordinates.map((p) => roundPosition(p, precision))),
      }) as Geometry;
    case 'Polygon':
    case 'MultiLineString':
      return Object.freeze({
        type: value.type,
        coordinates: Object.freeze(
          value.coordinates.map((part) =>
            Object.freeze(part.map((p) => roundPosition(p, precision))),
          ),
        ),
      }) as Geometry;
    case 'MultiPolygon':
      return Object.freeze({
        type: value.type,
        coordinates: Object.freeze(
          value.coordinates.map((polygon) =>
            Object.freeze(
              polygon.map((ring) => Object.freeze(ring.map((p) => roundPosition(p, precision)))),
            ),
          ),
        ),
      });
    case 'GeometryCollection':
      return Object.freeze({
        type: value.type,
        geometries: Object.freeze(value.geometries.map((g) => roundGeometry(g, precision))),
      });
  }
}

export interface WriteOptions {
  /** Decimal places each ordinate is rounded to. Default seven. */
  readonly precision?: number;
  /** Whether to write a bounding box alongside each geometry. Default false. */
  readonly bbox?: boolean;
}

function plainGeometry(value: Geometry): Record<string, unknown> {
  if (value.type === 'GeometryCollection') {
    return { type: value.type, geometries: value.geometries.map(plainGeometry) };
  }
  return { type: value.type, coordinates: value.coordinates as unknown };
}

/**
 * Write features as a `FeatureCollection`.
 *
 * Rings are written in the order they are held, and winding is not corrected.
 * A writer that quietly fixed its input would make {@link normaliseWinding}
 * unobservable, and a geometry could then not be written out as it is.
 */
export function writeGeoJSON(
  features: readonly Feature[],
  options: WriteOptions = {},
): Record<string, unknown> {
  const precision = options.precision ?? DEFAULT_PRECISION;
  return {
    type: 'FeatureCollection',
    features: features.map((feature) => {
      const value = feature.geometry === null ? null : roundGeometry(feature.geometry, precision);
      const box: BBox | null = value !== null && options.bbox === true ? bboxOf(value) : null;
      return {
        type: 'Feature',
        ...(feature.id === undefined ? {} : { id: feature.id }),
        ...(box === null ? {} : { bbox: [...box] }),
        geometry: value === null ? null : plainGeometry(value),
        properties: { ...feature.properties },
        ...(feature.extra ?? {}),
      };
    }),
  };
}

/** Write features as text. */
export function writeGeoJSONText(features: readonly Feature[], options: WriteOptions = {}): string {
  return JSON.stringify(writeGeoJSON(features, options));
}
