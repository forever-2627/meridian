import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  assertZoom,
  formatTile,
  gridSize,
  isValidTile,
  parseTile,
  sameTile,
  tile,
  tileAncestor,
  tileChildren,
  tileContains,
  tileNeighbour,
  tileNeighbours,
  tileParent,
  wrapTileX,
} from './tile.js';

describe('gridSize and assertZoom', () => {
  it('doubles the grid at each level', () => {
    expect(gridSize(0)).toBe(1);
    expect(gridSize(1)).toBe(2);
    expect(gridSize(10)).toBe(1024);
  });

  it('refuses a zoom that is not a non-negative integer in range', () => {
    for (const z of [-1, 1.5, 31, Number.NaN]) {
      expect(() => assertZoom(z)).toThrow();
    }
    try {
      assertZoom(-1);
    } catch (err) {
      expect(isGeoError(err, 'INVALID_ZOOM')).toBe(true);
    }
  });
});

describe('tile construction', () => {
  it('accepts every tile inside the grid', () => {
    expect(isValidTile(tile(0, 0, 0))).toBe(true);
    expect(isValidTile(tile(3, 3, 2))).toBe(true);
  });

  it('refuses coordinates outside the grid for the zoom', () => {
    expect(() => tile(1, 0, 0)).toThrow();
    expect(() => tile(4, 0, 2)).toThrow();
    expect(() => tile(-1, 0, 2)).toThrow();
    try {
      tile(4, 0, 2);
    } catch (err) {
      expect(isGeoError(err, 'INVALID_TILE')).toBe(true);
    }
  });

  it('refuses non-integer coordinates', () => {
    expect(() => tile(1.5, 0, 2)).toThrow();
    expect(() => tile(0, Number.NaN, 2)).toThrow();
  });

  it('compares tiles by all three fields', () => {
    expect(sameTile(tile(1, 2, 3), tile(1, 2, 3))).toBe(true);
    expect(sameTile(tile(1, 2, 3), tile(1, 3, 3))).toBe(false);
    expect(sameTile(tile(1, 2, 3), tile(1, 2, 4))).toBe(false);
  });
});

describe('formatting and parsing', () => {
  it('renders as z/x/y, the order tile urls use', () => {
    expect(formatTile(tile(5, 9, 4))).toBe('4/5/9');
  });

  it('round-trips through the text form', () => {
    for (const t of [tile(0, 0, 0), tile(1, 0, 1), tile(511, 340, 10)]) {
      expect(sameTile(parseTile(formatTile(t)), t)).toBe(true);
    }
  });

  it('refuses text that is not three integers', () => {
    for (const text of ['1/2', '1/2/3/4', 'a/b/c', '1/2/x', '']) {
      expect(() => parseTile(text)).toThrow();
    }
  });

  it('refuses a well-formed triple that is not a valid tile', () => {
    expect(() => parseTile('0/1/0')).toThrow();
  });

  it('tolerates surrounding whitespace', () => {
    expect(sameTile(parseTile('  4/5/9 '), tile(5, 9, 4))).toBe(true);
  });
});

describe('wrapTileX', () => {
  it('leaves an in-range column alone', () => {
    expect(wrapTileX(tile(2, 1, 2)).x).toBe(2);
  });

  it('wraps a column past either edge', () => {
    expect(wrapTileX({ x: 4, y: 1, z: 2 }).x).toBe(0);
    expect(wrapTileX({ x: -1, y: 1, z: 2 }).x).toBe(3);
    expect(wrapTileX({ x: -5, y: 1, z: 2 }).x).toBe(3);
  });

  it('leaves the row untouched, because the world does not wrap north to south', () => {
    expect(wrapTileX({ x: 5, y: 2, z: 2 }).y).toBe(2);
  });

  it('is not applied automatically by the constructor', () => {
    // Wrapping silently would turn an off-by-one in a coverage loop into a tile
    // from the wrong side of the world, which looks like real data.
    expect(() => tile(4, 1, 2)).toThrow();
  });
});

describe('ancestry', () => {
  it('halves the coordinates going up a level', () => {
    expect(tileParent(tile(5, 9, 4))).toEqual(tile(2, 4, 3));
  });

  it('gives zoom 0 no parent', () => {
    expect(tileParent(tile(0, 0, 0))).toBeNull();
  });

  it('climbs several levels at once, agreeing with repeated single steps', () => {
    let stepwise: ReturnType<typeof tile> | null = tile(213, 97, 8);
    for (let i = 0; i < 3; i += 1) stepwise = stepwise ? tileParent(stepwise) : null;
    expect(tileAncestor(tile(213, 97, 8), 3)).toEqual(stepwise);
  });

  it('returns null for an ancestor above zoom 0', () => {
    expect(tileAncestor(tile(1, 1, 1), 2)).toBeNull();
  });

  it('treats zero levels as the tile itself', () => {
    expect(tileAncestor(tile(3, 4, 5), 0)).toEqual(tile(3, 4, 5));
  });

  it('refuses a negative or fractional number of levels', () => {
    expect(() => tileAncestor(tile(3, 4, 5), -1)).toThrow();
    expect(() => tileAncestor(tile(3, 4, 5), 1.5)).toThrow();
  });
});

describe('children', () => {
  it('returns four tiles one level down in NW, NE, SW, SE order', () => {
    expect(tileChildren(tile(1, 1, 1))).toEqual([
      tile(2, 2, 2),
      tile(3, 2, 2),
      tile(2, 3, 2),
      tile(3, 3, 2),
    ]);
  });

  it('makes every child point back at its parent', () => {
    const parent = tile(6, 3, 4);
    for (const child of tileChildren(parent)) {
      expect(tileParent(child)).toEqual(parent);
    }
  });

  it('refuses to descend below the deepest zoom', () => {
    expect(() => tileChildren(tile(0, 0, 30))).toThrow();
  });
});

describe('tileContains', () => {
  it('says a tile contains itself', () => {
    expect(tileContains(tile(3, 4, 5), tile(3, 4, 5))).toBe(true);
  });

  it('says a tile contains all of its descendants', () => {
    const ancestor = tile(1, 1, 2);
    for (const child of tileChildren(ancestor)) {
      expect(tileContains(ancestor, child)).toBe(true);
      for (const grandchild of tileChildren(child)) {
        expect(tileContains(ancestor, grandchild)).toBe(true);
      }
    }
  });

  it('says a tile does not contain a neighbour or an ancestor', () => {
    expect(tileContains(tile(1, 1, 2), tile(2, 1, 2))).toBe(false);
    expect(tileContains(tile(1, 1, 2), tile(0, 0, 1))).toBe(false);
  });
});

describe('neighbours', () => {
  it('steps one tile in each direction', () => {
    expect(tileNeighbour(tile(2, 2, 3), 'east')).toEqual(tile(3, 2, 3));
    expect(tileNeighbour(tile(2, 2, 3), 'west')).toEqual(tile(1, 2, 3));
    expect(tileNeighbour(tile(2, 2, 3), 'north')).toEqual(tile(2, 1, 3));
    expect(tileNeighbour(tile(2, 2, 3), 'south')).toEqual(tile(2, 3, 3));
  });

  it('wraps east and west, because the world does', () => {
    expect(tileNeighbour(tile(3, 1, 2), 'east')).toEqual(tile(0, 1, 2));
    expect(tileNeighbour(tile(0, 1, 2), 'west')).toEqual(tile(3, 1, 2));
  });

  it('refuses to step off the top or bottom, because the world does not wrap there', () => {
    expect(tileNeighbour(tile(1, 0, 2), 'north')).toBeNull();
    expect(tileNeighbour(tile(1, 3, 2), 'south')).toBeNull();
  });

  it('lists four neighbours in the middle and three at an edge', () => {
    expect(tileNeighbours(tile(2, 2, 3)).length).toBe(4);
    expect(tileNeighbours(tile(2, 0, 3)).length).toBe(3);
  });

  it('makes stepping and stepping back the identity', () => {
    const start = tile(5, 5, 4);
    expect(tileNeighbour(tileNeighbour(start, 'east')!, 'west')).toEqual(start);
    expect(tileNeighbour(tileNeighbour(start, 'north')!, 'south')).toEqual(start);
  });

  it('gives the single tile at zoom 0 no neighbours at all', () => {
    // East and west wrap onto itself, north and south do not exist.
    expect(tileNeighbour(tile(0, 0, 0), 'east')).toEqual(tile(0, 0, 0));
    expect(tileNeighbour(tile(0, 0, 0), 'north')).toBeNull();
  });
});
