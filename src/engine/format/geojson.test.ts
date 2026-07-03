import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { bboxOf, geometry, positionCount, type Feature, type Geometry } from './geometry.js';
import {
  DEFAULT_PRECISION,
  parseGeoJSON,
  parseGeoJSONText,
  readGeometry,
  roundGeometry,
  roundOrdinate,
  writeGeoJSON,
  writeGeoJSONText,
} from './geojson.js';

const SQUARE = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
  [0, 0],
];

function feature(value: Geometry, properties: Record<string, unknown> = {}): Feature {
  return { type: 'Feature', geometry: value, properties };
}

describe('readGeometry', () => {
  it('reads each of the seven types', () => {
    expect(readGeometry({ type: 'Point', coordinates: [30, 10] }).type).toBe('Point');
    expect(
      positionCount(
        readGeometry({
          type: 'LineString',
          coordinates: [
            [30, 10],
            [10, 30],
          ],
        }),
      ),
    ).toBe(2);
    expect(positionCount(readGeometry({ type: 'Polygon', coordinates: [SQUARE] }))).toBe(5);
    expect(positionCount(readGeometry({ type: 'MultiPoint', coordinates: [[1, 2]] }))).toBe(1);
    expect(
      positionCount(
        readGeometry({
          type: 'MultiLineString',
          coordinates: [
            [
              [1, 2],
              [3, 4],
            ],
          ],
        }),
      ),
    ).toBe(2);
    expect(positionCount(readGeometry({ type: 'MultiPolygon', coordinates: [[SQUARE]] }))).toBe(5);
    expect(
      readGeometry({
        type: 'GeometryCollection',
        geometries: [{ type: 'Point', coordinates: [1, 2] }],
      }).type,
    ).toBe('GeometryCollection');
  });

  it('refuses a type the format does not define', () => {
    try {
      readGeometry({ type: 'Circle', coordinates: [0, 0] });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'UNSUPPORTED_GEOMETRY')).toBe(true);
    }
  });

  it('refuses a geometry with no coordinates member', () => {
    try {
      readGeometry({ type: 'Point' });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('reports the outer shape before the inner one', () => {
    // The checks run outermost first, so a value that is not even an array is
    // reported as that rather than as a ring problem.
    try {
      readGeometry({ type: 'Polygon', coordinates: 'not an array' });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(false);
    }
  });

  it('refuses a ring that does not close', () => {
    try {
      readGeometry({ type: 'Polygon', coordinates: [SQUARE.slice(0, 4)] });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('refuses a latitude outside ninety', () => {
    try {
      readGeometry({ type: 'Point', coordinates: [0, 91] });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_LATITUDE')).toBe(true);
    }
  });

  it('reads a nested collection', () => {
    const value = readGeometry({
      type: 'GeometryCollection',
      geometries: [
        { type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2] }] },
      ],
    });
    expect(positionCount(value)).toBe(1);
  });
});

describe('parseGeoJSON', () => {
  it('turns a bare geometry into one feature with no properties', () => {
    const features = parseGeoJSON({ type: 'Point', coordinates: [30, 10] });
    expect(features).toHaveLength(1);
    expect(features[0]?.properties).toEqual({});
    expect(features[0]?.geometry?.type).toBe('Point');
  });

  it('reads a feature', () => {
    const features = parseGeoJSON({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [1, 2] },
      properties: { name: 'here' },
    });
    expect(features[0]?.properties).toEqual({ name: 'here' });
  });

  it('reads a collection into its members', () => {
    const features = parseGeoJSON({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2] }, properties: null },
        { type: 'Feature', geometry: null, properties: { only: 'attributes' } },
      ],
    });
    expect(features).toHaveLength(2);
    expect(features[0]?.properties).toEqual({});
    expect(features[1]?.geometry).toBeNull();
  });

  it('keeps an id of either allowed kind', () => {
    for (const id of ['a', 7]) {
      const features = parseGeoJSON({
        type: 'Feature',
        id,
        geometry: null,
        properties: {},
      });
      expect(features[0]?.id).toBe(id);
    }
  });

  it('refuses an id that is neither', () => {
    try {
      parseGeoJSON({ type: 'Feature', id: { nested: true }, geometry: null, properties: {} });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('keeps members the format does not define', () => {
    // A service that adds a field should not break a client that ignores it,
    // and dropping the field makes a round trip lossy without saying so.
    const features = parseGeoJSON({
      type: 'Feature',
      geometry: null,
      properties: {},
      tippecanoe: { layer: 'roads' },
    });
    expect(features[0]?.extra).toEqual({ tippecanoe: { layer: 'roads' } });
  });

  it('carries unknown members back out again', () => {
    const source = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [1, 2] },
      properties: {},
      when: '2020',
    };
    const written = writeGeoJSON(parseGeoJSON(source)) as {
      features: Array<Record<string, unknown>>;
    };
    expect(written.features[0]?.['when']).toBe('2020');
  });

  it('refuses a collection holding something that is not a feature', () => {
    try {
      parseGeoJSON({
        type: 'FeatureCollection',
        features: [{ type: 'Point', coordinates: [1, 2] }],
      });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a document that is not an object', () => {
    for (const bad of [null, 7, 'Point', [1, 2]]) {
      try {
        parseGeoJSON(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('reports bad JSON as a malformed input rather than letting it escape', () => {
    try {
      parseGeoJSONText('{"type": "Point",}');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('reads a document from text', () => {
    const features = parseGeoJSONText('{"type":"Point","coordinates":[3,4]}');
    expect(features[0]?.geometry?.type).toBe('Point');
  });
});

describe('stated bounding boxes', () => {
  it('accepts one that agrees with the geometry', () => {
    expect(() =>
      parseGeoJSON({
        type: 'Feature',
        bbox: [0, 0, 10, 10],
        geometry: { type: 'Polygon', coordinates: [SQUARE] },
        properties: {},
      }),
    ).not.toThrow();
  });

  it('refuses one that does not, rather than correcting it', () => {
    // A wrong box usually means the coordinates were edited and the box was
    // not. Recomputing it turns evidence of a stale file into silence.
    try {
      parseGeoJSON({
        type: 'Feature',
        bbox: [0, 0, 5, 5],
        geometry: { type: 'Polygon', coordinates: [SQUARE] },
        properties: {},
      });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('reads the six-number form by dropping the elevations', () => {
    expect(() =>
      parseGeoJSON({
        type: 'Feature',
        bbox: [0, 0, 100, 10, 10, 200],
        geometry: { type: 'Polygon', coordinates: [SQUARE] },
        properties: {},
      }),
    ).not.toThrow();
  });

  it('refuses a box that is not four or six numbers', () => {
    try {
      parseGeoJSON({ type: 'Feature', bbox: [0, 0, 10], geometry: null, properties: {} });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('roundOrdinate', () => {
  it('rounds to the stated number of places', () => {
    expect(roundOrdinate(1.23456789, 3)).toBe(1.235);
    expect(roundOrdinate(1.23456789, 0)).toBe(1);
  });

  it('rounds a half away from zero on both sides', () => {
    // Math.round sends -0.5 to -0, which breaks the symmetry either side of a
    // boundary that coordinates cross constantly.
    expect(roundOrdinate(0.5, 0)).toBe(1);
    expect(roundOrdinate(-0.5, 0)).toBe(-1);
    expect(roundOrdinate(2.5, 0)).toBe(3);
    expect(roundOrdinate(-2.5, 0)).toBe(-3);
  });

  it('leaves a value already at that precision alone', () => {
    expect(roundOrdinate(1.5, 7)).toBe(1.5);
  });

  it('refuses a precision it cannot represent', () => {
    for (const bad of [-1, 16, 2.5]) {
      try {
        roundOrdinate(1, bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('roundGeometry', () => {
  it('rounds every ordinate of every type', () => {
    const value = roundGeometry(
      geometry('MultiPolygon', [
        [
          [
            [0.123456789, 0.987654321],
            [10.111111111, 0],
            [10, 10],
            [0.123456789, 0.987654321],
          ],
        ],
      ]),
      3,
    );
    expect(bboxOf(value)).toEqual([0.123, 0, 10.111, 10]);
  });

  it('does nothing the second time', () => {
    // What keeps a feature stable across repeated reads and writes rather than
    // drifting a little on each pass through storage.
    const source = geometry('LineString', [
      [1.23456789, 2.3456789],
      [-9.87654321, -0.00000005],
    ]);
    for (const precision of [0, 1, 3, 7, 12]) {
      const once = roundGeometry(source, precision);
      expect(roundGeometry(once, precision)).toEqual(once);
    }
  });

  it('keeps elevation', () => {
    const value = roundGeometry(geometry('Point', [1.111111, 2.222222, 333.333333]), 2);
    expect(value.type === 'Point' ? value.coordinates : null).toEqual([1.11, 2.22, 333.33]);
  });

  it('leaves an empty geometry alone', () => {
    const empty = geometry('Point', []);
    expect(roundGeometry(empty, 3)).toBe(empty);
  });

  it('reaches into a collection', () => {
    const value = roundGeometry(
      geometry('GeometryCollection', [geometry('Point', [1.23456789, 0])]),
      2,
    );
    expect(bboxOf(value)).toEqual([1.23, 0, 1.23, 0]);
  });
});

describe('writeGeoJSON', () => {
  it('writes a collection whatever it was given', () => {
    const written = writeGeoJSON([feature(geometry('Point', [1, 2]))]);
    expect(written['type']).toBe('FeatureCollection');
  });

  it('rounds to seven places by default', () => {
    expect(DEFAULT_PRECISION).toBe(7);
    const written = writeGeoJSON([feature(geometry('Point', [1.123456789, 0]))]) as {
      features: Array<{ geometry: { coordinates: number[] } }>;
    };
    expect(written.features[0]?.geometry.coordinates[0]).toBe(1.1234568);
  });

  it('writes a bounding box only when asked', () => {
    const plain = writeGeoJSON([feature(geometry('Polygon', [SQUARE]))]) as {
      features: Array<Record<string, unknown>>;
    };
    expect(plain.features[0]?.['bbox']).toBeUndefined();
    const boxed = writeGeoJSON([feature(geometry('Polygon', [SQUARE]))], { bbox: true }) as {
      features: Array<Record<string, unknown>>;
    };
    expect(boxed.features[0]?.['bbox']).toEqual([0, 0, 10, 10]);
  });

  it('does not correct winding on the way out', () => {
    // A writer that fixed its input quietly would make normaliseWinding
    // unobservable and mean a geometry could not be written out as held.
    const reversed = [...SQUARE].reverse();
    const written = writeGeoJSON([feature(geometry('Polygon', [reversed]))]) as {
      features: Array<{ geometry: { coordinates: number[][][] } }>;
    };
    expect(written.features[0]?.geometry.coordinates[0]).toEqual(reversed);
  });

  it('survives a round trip through text', () => {
    const source = [
      feature(geometry('Polygon', [SQUARE]), { name: 'square' }),
      feature(geometry('Point', [1.5, -2.25])),
    ];
    const back = parseGeoJSONText(writeGeoJSONText(source));
    expect(back).toHaveLength(2);
    expect(back[0]?.properties).toEqual({ name: 'square' });
    expect(back[1]?.geometry).toEqual(source[1]?.geometry);
  });

  it('writes a null geometry as null', () => {
    const written = writeGeoJSON([{ type: 'Feature', geometry: null, properties: {} }]) as {
      features: Array<{ geometry: unknown }>;
    };
    expect(written.features[0]?.geometry).toBeNull();
  });

  it('writes a box it would then accept back', () => {
    const written = writeGeoJSON([feature(geometry('Polygon', [SQUARE]))], { bbox: true });
    expect(() => parseGeoJSON(written)).not.toThrow();
  });
});
