import { describe, expect, it } from 'vitest';
import { isGeoError, type GeoError } from '../core/errors.js';
import { bboxOf, geometry, isEmptyGeometry, positionCount } from './geometry.js';
import { parseWKT, writeWKT } from './wkt.js';

const SQUARE = [
  [35, 10],
  [45, 45],
  [15, 40],
  [35, 10],
];

function offsetOf(run: () => unknown): number {
  try {
    run();
  } catch (error) {
    expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    return (error as GeoError).detail['offset'] as number;
  }
  throw new Error('expected a failure');
}

describe('parseWKT', () => {
  it('reads a point', () => {
    const value = parseWKT('POINT (30 10)');
    expect(value.type).toBe('Point');
    expect(bboxOf(value)).toEqual([30, 10, 30, 10]);
  });

  it('reads a line', () => {
    expect(positionCount(parseWKT('LINESTRING (30 10, 10 30, 40 40)'))).toBe(3);
  });

  it('reads a polygon with a hole', () => {
    const value = parseWKT(
      'POLYGON ((35 10, 45 45, 15 40, 10 20, 35 10), (20 30, 35 35, 30 20, 20 30))',
    );
    expect(value.type).toBe('Polygon');
    expect(positionCount(value)).toBe(9);
  });

  it('reads both shapes of multi point', () => {
    // Both are in the wild and neither is more correct than the other.
    expect(positionCount(parseWKT('MULTIPOINT (10 40, 40 30)'))).toBe(2);
    expect(positionCount(parseWKT('MULTIPOINT ((10 40), (40 30))'))).toBe(2);
  });

  it('reads a multi line and a multi polygon', () => {
    expect(positionCount(parseWKT('MULTILINESTRING ((10 10, 20 20), (40 40, 30 30))'))).toBe(4);
    expect(
      positionCount(
        parseWKT('MULTIPOLYGON (((30 20, 45 40, 10 40, 30 20)), ((15 5, 40 10, 25 5, 15 5)))'),
      ),
    ).toBe(8);
  });

  it('reads a collection', () => {
    const value = parseWKT('GEOMETRYCOLLECTION (POINT (4 6), LINESTRING (4 6, 7 10))');
    expect(value.type).toBe('GeometryCollection');
    expect(positionCount(value)).toBe(3);
  });

  it('reads a nested collection', () => {
    const value = parseWKT('GEOMETRYCOLLECTION (GEOMETRYCOLLECTION (POINT (1 2)))');
    expect(positionCount(value)).toBe(1);
  });

  it('is not fussy about case or spacing', () => {
    for (const text of [
      'point(30 10)',
      'Point ( 30  10 )',
      'POINT\n\t(30\t10)',
      '  POINT (30 10)  ',
    ]) {
      expect(bboxOf(parseWKT(text))).toEqual([30, 10, 30, 10]);
    }
  });

  it('reads EMPTY for every type', () => {
    for (const keyword of [
      'POINT',
      'LINESTRING',
      'POLYGON',
      'MULTIPOINT',
      'MULTILINESTRING',
      'MULTIPOLYGON',
      'GEOMETRYCOLLECTION',
    ]) {
      expect(isEmptyGeometry(parseWKT(`${keyword} EMPTY`))).toBe(true);
    }
  });

  it('reads a third ordinate after Z', () => {
    const value = parseWKT('POINT Z (30 10 5)');
    expect(value.type === 'Point' ? value.coordinates : null).toEqual([30, 10, 5]);
  });

  it('reads and discards the measure after M', () => {
    // A measure is a linear reference along the geometry, not a coordinate.
    const value = parseWKT('POINT M (30 10 99)');
    expect(value.type === 'Point' ? value.coordinates : null).toEqual([30, 10]);
  });

  it('reads both after ZM', () => {
    const value = parseWKT('POINT ZM (30 10 5 99)');
    expect(value.type === 'Point' ? value.coordinates : null).toEqual([30, 10, 5]);
  });

  it('carries the dimension through a whole line', () => {
    expect(positionCount(parseWKT('LINESTRING Z (1 2 3, 4 5 6)'))).toBe(2);
    expect(parseWKT('LINESTRING ZM (1 2 3 4, 5 6 7 8)').type).toBe('LineString');
  });

  it('reads negative and exponent forms', () => {
    expect(bboxOf(parseWKT('POINT (-1.5e2 -0.25)'))).toEqual([-150, -0.25, -150, -0.25]);
  });

  it('refuses a comma between ordinates', () => {
    // The trap in the format: this is a syntax error, not a two-ordinate point.
    try {
      parseWKT('POINT (30, 10)');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a type it does not know', () => {
    try {
      parseWKT('CIRCULARSTRING (1 2, 3 4, 5 6)');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses text after the geometry', () => {
    try {
      parseWKT('POINT (30 10) POINT (1 2)');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses an unclosed bracket', () => {
    try {
      parseWKT('POLYGON ((35 10, 45 45, 15 40, 35 10)');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a ring that does not close', () => {
    try {
      parseWKT('POLYGON ((35 10, 45 45, 15 40, 10 20))');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('says where it stopped', () => {
    const early = offsetOf(() => parseWKT('POINT (30, 10)'));
    const late = offsetOf(() => parseWKT('LINESTRING (1 2, 3 4, 5 6, 7, 8)'));
    expect(early).toBeGreaterThan(0);
    expect(late).toBeGreaterThan(early);
  });

  it('points at the offending character rather than the start', () => {
    const text = 'MULTILINESTRING ((10 10, 20 20), (40 40, 30 x))';
    expect(offsetOf(() => parseWKT(text))).toBeGreaterThan(text.indexOf('40 40'));
  });
});

describe('writeWKT', () => {
  it('writes each type in the form it reads back', () => {
    for (const text of [
      'POINT (30 10)',
      'LINESTRING (30 10, 10 30, 40 40)',
      'POLYGON ((35 10, 45 45, 15 40, 35 10))',
      'MULTIPOINT (10 40, 40 30)',
      'MULTILINESTRING ((10 10, 20 20), (40 40, 30 30))',
      'MULTIPOLYGON (((30 20, 45 40, 10 40, 30 20)))',
      'GEOMETRYCOLLECTION (POINT (4 6), LINESTRING (4 6, 7 10))',
    ]) {
      expect(writeWKT(parseWKT(text))).toBe(text);
    }
  });

  it('writes an empty geometry as EMPTY', () => {
    expect(writeWKT(geometry('Point', []))).toBe('POINT EMPTY');
    expect(writeWKT(geometry('Polygon', []))).toBe('POLYGON EMPTY');
  });

  it('declares the dimension in the header, not in the positions', () => {
    expect(writeWKT(geometry('Point', [30, 10, 5]))).toBe('POINT Z (30 10 5)');
    expect(writeWKT(geometry('Point', [30, 10]))).toBe('POINT (30 10)');
  });

  it('round trips a geometry carrying elevation', () => {
    const text = 'LINESTRING Z (1 2 3, 4 5 6)';
    expect(writeWKT(parseWKT(text))).toBe(text);
  });

  it('rounds to the stated precision', () => {
    const value = geometry('Point', [1.23456789, 9.87654321]);
    expect(writeWKT(value, 3)).toBe('POINT (1.235 9.877)');
    expect(writeWKT(value, 0)).toBe('POINT (1 10)');
  });

  it('writes a whole number without a decimal point', () => {
    expect(writeWKT(geometry('Point', [30.0, 10.0]))).toBe('POINT (30 10)');
  });

  it('writes a negative zero as zero', () => {
    expect(writeWKT(geometry('Point', [-0.0001, 0]), 2)).toBe('POINT (0 0)');
  });

  it('does not correct winding', () => {
    const reversed = [...SQUARE].reverse();
    expect(writeWKT(geometry('Polygon', [reversed]))).toBe(
      'POLYGON ((35 10, 15 40, 45 45, 35 10))',
    );
  });

  it('survives a round trip at a stated precision', () => {
    const source = geometry('Polygon', [SQUARE]);
    const once = writeWKT(source, 4);
    expect(writeWKT(parseWKT(once), 4)).toBe(once);
  });
});
