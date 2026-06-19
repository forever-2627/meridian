import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { bounds, boundsIntersect, latLng } from '../geodesy/types.js';
import { deepestZoomWithin, tileCountForBounds, tilesForBounds } from './coverage.js';
import { tileBounds, tileForPosition } from './pyramid.js';
import { formatTile, tile } from './tile.js';

describe('tilesForBounds', () => {
  it('returns the single tile at zoom 0', () => {
    expect(tilesForBounds(bounds(-10, -10, 10, 10), 0)).toEqual([tile(0, 0, 0)]);
  });

  it('covers the whole world when asked for the whole world', () => {
    for (const z of [1, 2, 3]) {
      expect(tilesForBounds(bounds(-180, -85, 180, 85), z).length).toBe(4 ** z);
    }
  });

  it('returns tiles in row-major order from the north-west', () => {
    const tiles = tilesForBounds(bounds(-180, -85, 180, 85), 2);
    expect(formatTile(tiles[0]!)).toBe('2/0/0');
    expect(formatTile(tiles[1]!)).toBe('2/1/0');
    expect(formatTile(tiles[4]!)).toBe('2/0/1');
  });

  it('includes the tile containing each corner of the box', () => {
    const box = bounds(-5, 40, 12, 52);
    for (const z of [4, 6, 9]) {
      const tiles = tilesForBounds(box, z).map(formatTile);
      for (const corner of [
        latLng(box.west, box.south),
        latLng(box.east, box.south),
        latLng(box.west, box.north),
        latLng(box.east, box.north),
      ]) {
        expect(tiles).toContain(formatTile(tileForPosition(corner, z)));
      }
    }
  });

  it('returns only tiles that actually intersect the box', () => {
    const box = bounds(-5, 40, 12, 52);
    for (const t of tilesForBounds(box, 7)) {
      const b = tileBounds(t);
      expect(boundsIntersect(box, bounds(b.west, b.south, b.east, b.north))).toBe(true);
    }
  });

  it('returns no duplicates', () => {
    const tiles = tilesForBounds(bounds(-30, -20, 40, 30), 6).map(formatTile);
    expect(new Set(tiles).size).toBe(tiles.length);
  });

  it('handles a degenerate box as a single tile', () => {
    expect(tilesForBounds(bounds(5, 5, 5, 5), 8).length).toBe(1);
  });

  it('refuses an invalid zoom', () => {
    expect(() => tilesForBounds(bounds(0, 0, 1, 1), -1)).toThrow();
    try {
      tilesForBounds(bounds(0, 0, 1, 1), 1.5);
    } catch (err) {
      expect(isGeoError(err, 'INVALID_ZOOM')).toBe(true);
    }
  });
});

describe('tilesForBounds across the antimeridian', () => {
  const wrapped = bounds(170, -10, -170, 10);

  it('returns the sliver, not the rest of the world', () => {
    // The bug this guards against takes a min and a max column and walks
    // between them, which covers everything *except* what was asked for. At
    // zoom 6 that is 60 columns instead of 4.
    const z = 6;
    const columns = new Set(tilesForBounds(wrapped, z).map((t) => t.x));
    expect(columns.size).toBeLessThan(8);
    expect(columns.size).toBeGreaterThan(0);
  });

  it('includes columns from both edges of the world', () => {
    const z = 5;
    const columns = [...new Set(tilesForBounds(wrapped, z).map((t) => t.x))].sort((a, b) => a - b);
    expect(columns[0]).toBe(0);
    expect(columns[columns.length - 1]).toBe(2 ** z - 1);
  });

  it('excludes the prime meridian, which lies on the far side', () => {
    const z = 5;
    const tiles = tilesForBounds(wrapped, z).map(formatTile);
    expect(tiles).not.toContain(formatTile(tileForPosition(latLng(0, 0), z)));
  });

  it('includes tiles on both sides of the antimeridian', () => {
    const z = 5;
    const tiles = tilesForBounds(wrapped, z).map(formatTile);
    expect(tiles).toContain(formatTile(tileForPosition(latLng(175, 0), z)));
    expect(tiles).toContain(formatTile(tileForPosition(latLng(-175, 0), z)));
  });

  it('needs the same number of tiles as the equivalent box that does not wrap', () => {
    const equivalent = bounds(-10, -10, 10, 10);
    for (const z of [3, 5, 7]) {
      expect(tilesForBounds(wrapped, z).length).toBe(tilesForBounds(equivalent, z).length);
    }
  });
});

describe('tileCountForBounds', () => {
  it('agrees with the length of the list it avoids building', () => {
    const boxes = [
      bounds(-180, -85, 180, 85),
      bounds(-5, 40, 12, 52),
      bounds(170, -10, -170, 10),
      bounds(5, 5, 5, 5),
    ];
    for (const box of boxes) {
      for (const z of [0, 2, 5, 8]) {
        expect(tileCountForBounds(box, z)).toBe(tilesForBounds(box, z).length);
      }
    }
  });

  it('never falls as the zoom deepens', () => {
    const box = bounds(-5, 40, 12, 52);
    for (let z = 0; z < 14; z += 1) {
      expect(tileCountForBounds(box, z + 1)).toBeGreaterThanOrEqual(tileCountForBounds(box, z));
    }
  });

  it('approaches four times per level once the box spans many tiles', () => {
    // At shallow zooms the count is dominated by which side of a tile boundary
    // each edge lands on, and the ratio can be as low as 1. The four is an
    // asymptote, not an invariant, so the test says so.
    const box = bounds(-5, 40, 12, 52);
    for (let z = 10; z < 15; z += 1) {
      const ratio = tileCountForBounds(box, z + 1) / tileCountForBounds(box, z);
      expect(ratio).toBeGreaterThan(3.8);
      expect(ratio).toBeLessThan(4.2);
    }
  });
});

describe('deepestZoomWithin', () => {
  it('never exceeds the budget at the level it returns', () => {
    const box = bounds(-5, 40, 12, 52);
    for (const budget of [1, 4, 16, 100, 1000]) {
      const z = deepestZoomWithin(box, budget);
      expect(tileCountForBounds(box, z)).toBeLessThanOrEqual(budget);
    }
  });

  it('exceeds the budget one level deeper, so the answer is the deepest', () => {
    const box = bounds(-5, 40, 12, 52);
    for (const budget of [4, 16, 100]) {
      const z = deepestZoomWithin(box, budget);
      if (z < 22) {
        expect(tileCountForBounds(box, z + 1)).toBeGreaterThan(budget);
      }
    }
  });

  it('returns 0 for a budget of one tile', () => {
    expect(deepestZoomWithin(bounds(-180, -85, 180, 85), 1)).toBe(0);
  });

  it('goes deeper for a smaller box at the same budget', () => {
    const big = deepestZoomWithin(bounds(-90, -45, 90, 45), 64);
    const small = deepestZoomWithin(bounds(-1, -1, 1, 1), 64);
    expect(small).toBeGreaterThan(big);
  });

  it('respects the maximum zoom it is given', () => {
    expect(deepestZoomWithin(bounds(0, 0, 0.0001, 0.0001), 1000, 6)).toBeLessThanOrEqual(6);
  });

  it('refuses a budget that is not a positive integer', () => {
    expect(() => deepestZoomWithin(bounds(0, 0, 1, 1), 0)).toThrow();
    expect(() => deepestZoomWithin(bounds(0, 0, 1, 1), 2.5)).toThrow();
  });
});
