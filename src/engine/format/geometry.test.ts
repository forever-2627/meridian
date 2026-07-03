import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  GEOMETRY_TYPES,
  bboxOf,
  checkRing,
  geometry,
  hasElevation,
  isEmptyGeometry,
  isGeometryType,
  position,
  positionCount,
  positionsOf,
  samePosition,
  type Position,
} from './geometry.js';

const SQUARE: number[][] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
  [0, 0],
];

describe('position', () => {
  it('takes a pair or a triple', () => {
    expect(position([30, 10])).toEqual([30, 10]);
    expect(position([30, 10, 250])).toEqual([30, 10, 250]);
  });

  it('reads longitude first', () => {
    const [lon, lat] = position([30, 10]);
    expect(lon).toBe(30);
    expect(lat).toBe(10);
  });

  it('refuses a latitude outside ninety rather than swapping the pair', () => {
    // A swap that is sometimes right is worse than a refusal that is always
    // honest: 100, 20 is a real position and 20, 100 is a mistake.
    try {
      position([20, 100]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_LATITUDE')).toBe(true);
    }
    expect(position([100, 20])).toEqual([100, 20]);
  });

  it('takes a longitude past the antimeridian as written', () => {
    // A line crossing it is commonly written this way and folding here would
    // cut the line into pieces during the parse.
    expect(position([181.5, 0])).toEqual([181.5, 0]);
    expect(position([-540, 0])).toEqual([-540, 0]);
  });

  it('takes the poles', () => {
    expect(position([0, 90])).toEqual([0, 90]);
    expect(position([0, -90])).toEqual([0, -90]);
  });

  it('refuses a length that is not two or three', () => {
    for (const bad of [[], [1], [1, 2, 3, 4]]) {
      try {
        position(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('refuses an ordinate that is not a finite number', () => {
    for (const bad of [
      [Number.NaN, 0],
      [0, Infinity],
      ['30' as unknown as number, 10],
    ]) {
      try {
        position(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('gives back something that cannot be edited', () => {
    const value = position([1, 2]);
    expect(Object.isFrozen(value)).toBe(true);
  });
});

describe('samePosition', () => {
  it('compares every ordinate', () => {
    expect(samePosition([1, 2], [1, 2])).toBe(true);
    expect(samePosition([1, 2], [1, 3])).toBe(false);
  });

  it('treats a pair and a triple as different', () => {
    expect(samePosition([1, 2], [1, 2, 0])).toBe(false);
  });
});

describe('checkRing', () => {
  it('accepts a closed square', () => {
    expect(() => checkRing(SQUARE.map(position))).not.toThrow();
  });

  it('refuses a ring that does not close', () => {
    try {
      checkRing(SQUARE.slice(0, 4).map(position));
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('refuses a ring of three, which is a line pretending', () => {
    try {
      checkRing(
        [
          [0, 0],
          [1, 1],
          [0, 0],
        ].map(position),
      );
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('minds the elevation when deciding a ring is closed', () => {
    try {
      checkRing(
        [
          [0, 0, 5],
          [10, 0, 5],
          [10, 10, 5],
          [0, 0],
        ].map(position),
      );
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });
});

describe('geometry', () => {
  it('builds each of the seven types', () => {
    expect(GEOMETRY_TYPES).toHaveLength(7);
    for (const type of GEOMETRY_TYPES) expect(isGeometryType(type)).toBe(true);
    expect(isGeometryType('Circle')).toBe(false);
  });

  it('refuses a line of one position', () => {
    try {
      geometry('LineString', [[0, 0]]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('accepts a multi point of one', () => {
    // Not the same rule: one point is a perfectly good collection of points.
    expect(positionCount(geometry('MultiPoint', [[0, 0]]))).toBe(1);
  });

  it('checks every ring of a polygon, holes included', () => {
    try {
      geometry('Polygon', [SQUARE, SQUARE.slice(0, 4)]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('checks every ring of every polygon in a multi polygon', () => {
    try {
      geometry('MultiPolygon', [[SQUARE], [SQUARE.slice(0, 4)]]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('builds an empty geometry of every kind', () => {
    for (const type of GEOMETRY_TYPES) {
      const value = geometry(type, []);
      expect(isEmptyGeometry(value)).toBe(true);
    }
  });

  it('nests collections', () => {
    const inner = geometry('GeometryCollection', [geometry('Point', [1, 2])]);
    const outer = geometry('GeometryCollection', [inner, geometry('Point', [3, 4])]);
    expect(positionsOf(outer)).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('refuses a type it does not know', () => {
    try {
      geometry('Circle' as never, []);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'UNSUPPORTED_GEOMETRY')).toBe(true);
    }
  });

  it('cannot be edited after it is built', () => {
    const value = geometry('LineString', [
      [0, 0],
      [1, 1],
    ]);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.type === 'LineString' ? value.coordinates : null)).toBe(true);
  });
});

describe('positionsOf', () => {
  it('walks each type in the order the format writes it', () => {
    expect(positionsOf(geometry('Point', [1, 2]))).toEqual([[1, 2]]);
    expect(positionCount(geometry('Polygon', [SQUARE, SQUARE]))).toBe(10);
    expect(positionCount(geometry('MultiPolygon', [[SQUARE], [SQUARE]]))).toBe(10);
    expect(
      positionCount(
        geometry('MultiLineString', [
          [
            [0, 0],
            [1, 1],
          ],
          [
            [2, 2],
            [3, 3],
            [4, 4],
          ],
        ]),
      ),
    ).toBe(5);
  });

  it('finds nothing in an empty geometry', () => {
    expect(positionsOf(geometry('Point', []))).toEqual([]);
    expect(positionsOf(geometry('GeometryCollection', []))).toEqual([]);
  });
});

describe('bboxOf', () => {
  it('bounds a polygon', () => {
    expect(bboxOf(geometry('Polygon', [SQUARE]))).toEqual([0, 0, 10, 10]);
  });

  it('is null for a geometry holding nothing', () => {
    expect(bboxOf(geometry('Point', []))).toBeNull();
  });

  it('keeps a longitude past the antimeridian rather than folding it', () => {
    const line = geometry('LineString', [
      [179, 0],
      [182, 1],
    ]);
    expect(bboxOf(line)).toEqual([179, 0, 182, 1]);
  });

  it('bounds every member of a collection together', () => {
    const value = geometry('GeometryCollection', [
      geometry('Point', [-5, -5]),
      geometry('Polygon', [SQUARE]),
    ]);
    expect(bboxOf(value)).toEqual([-5, -5, 10, 10]);
  });
});

describe('hasElevation', () => {
  it('is true only when every position carries one', () => {
    expect(
      hasElevation(
        geometry('LineString', [
          [0, 0, 1],
          [1, 1, 2],
        ]),
      ),
    ).toBe(true);
    expect(
      hasElevation(
        geometry('LineString', [
          [0, 0, 1],
          [1, 1],
        ]),
      ),
    ).toBe(false);
  });

  it('is false for a geometry holding nothing', () => {
    expect(hasElevation(geometry('Point', []))).toBe(false);
  });
});

describe('frozen values', () => {
  it('refuses an edit to a position that escaped into a geometry', () => {
    const value = geometry('Point', [1, 2]);
    const coordinates = (value as { coordinates: Position }).coordinates as unknown as number[];
    expect(() => {
      coordinates[0] = 99;
    }).toThrow();
  });
});
