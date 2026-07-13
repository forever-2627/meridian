import { describe, expect, it } from 'vitest';
import type { Geometry, Position } from './geometry.js';
import { allPositions, hasParts, linesOf, pathsOf, pointsOf, ringsOf, shapesOf } from './parts.js';

const POINT: Geometry = { type: 'Point', coordinates: [1, 2] };
const MULTI_POINT: Geometry = {
  type: 'MultiPoint',
  coordinates: [
    [1, 2],
    [3, 4],
  ],
};
const LINE: Geometry = {
  type: 'LineString',
  coordinates: [
    [0, 0],
    [1, 1],
  ],
};
const MULTI_LINE: Geometry = {
  type: 'MultiLineString',
  coordinates: [
    [
      [0, 0],
      [1, 1],
    ],
    [
      [2, 2],
      [3, 3],
    ],
  ],
};
const RING: readonly Position[] = [
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
  [0, 0],
];
const HOLE: readonly Position[] = [
  [1, 1],
  [2, 1],
  [2, 2],
  [1, 2],
  [1, 1],
];
const POLYGON: Geometry = { type: 'Polygon', coordinates: [RING, HOLE] };
const MULTI_POLYGON: Geometry = { type: 'MultiPolygon', coordinates: [[RING, HOLE], [RING]] };
const COLLECTION: Geometry = { type: 'GeometryCollection', geometries: [POINT, LINE] };

describe('pointsOf', () => {
  it('gives the one position of a point', () => {
    expect(pointsOf(POINT)).toEqual([[1, 2]]);
  });

  it('gives every position of a multipoint', () => {
    expect(pointsOf(MULTI_POINT)).toHaveLength(2);
  });

  it('gives none for anything that is not a point', () => {
    for (const value of [LINE, MULTI_LINE, POLYGON, MULTI_POLYGON, COLLECTION]) {
      expect(pointsOf(value)).toEqual([]);
    }
  });
});

describe('linesOf', () => {
  it('gives one path for a line and several for a multi', () => {
    expect(linesOf(LINE)).toHaveLength(1);
    expect(linesOf(MULTI_LINE)).toHaveLength(2);
  });

  it('gives none for a polygon, whose rings are not open paths', () => {
    expect(linesOf(POLYGON)).toEqual([]);
  });
});

describe('shapesOf', () => {
  it('keeps a polygon whole, outer ring then holes', () => {
    const shapes = shapesOf(POLYGON);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]).toHaveLength(2);
  });

  it('keeps the parts of a multipolygon apart', () => {
    const shapes = shapesOf(MULTI_POLYGON);
    expect(shapes).toHaveLength(2);
    expect(shapes[0]).toHaveLength(2);
    expect(shapes[1]).toHaveLength(1);
  });

  it('is what tells a hole from a separate part, which a flat list cannot', () => {
    expect(shapesOf(MULTI_POLYGON).map((shape) => shape.length)).toEqual([2, 1]);
    expect(ringsOf(MULTI_POLYGON)).toHaveLength(3);
  });
});

describe('pathsOf', () => {
  it('walks the lines and then the rings', () => {
    expect(pathsOf(MULTI_POLYGON)).toHaveLength(3);
    expect(pathsOf(MULTI_LINE)).toHaveLength(2);
    expect(pathsOf(POINT)).toEqual([]);
  });
});

describe('allPositions', () => {
  it('reaches every position of every part', () => {
    expect(allPositions(POLYGON)).toHaveLength(RING.length + HOLE.length);
    expect(allPositions(MULTI_POINT)).toHaveLength(2);
  });

  it('finds nothing in an empty geometry', () => {
    expect(allPositions({ type: 'LineString', coordinates: [] })).toEqual([]);
  });
});

describe('a geometry collection', () => {
  it('reports no parts of its own', () => {
    // Its members can be of any type, collections included, so flattening one
    // would silently merge shapes that were kept apart deliberately.
    expect(pointsOf(COLLECTION)).toEqual([]);
    expect(pathsOf(COLLECTION)).toEqual([]);
    expect(shapesOf(COLLECTION)).toEqual([]);
    expect(hasParts(COLLECTION)).toBe(false);
  });
});

describe('hasParts', () => {
  it('is true wherever there is something to draw', () => {
    for (const value of [POINT, MULTI_POINT, LINE, MULTI_LINE, POLYGON, MULTI_POLYGON]) {
      expect(hasParts(value)).toBe(true);
    }
  });

  it('is false for a geometry carrying nothing', () => {
    expect(hasParts({ type: 'MultiPoint', coordinates: [] })).toBe(false);
  });
});
