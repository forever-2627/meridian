import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TILE_SIZE_PX,
  OGC_PIXEL_SIZE_M,
  WEB_MERCATOR_EXTENT_M,
  WEB_MERCATOR_MAX_LATITUDE,
  ZOOM_0_RESOLUTION_M_PER_PX,
} from '../core/constants.js';
import { isGeoError } from '../core/errors.js';
import { latLng } from '../geodesy/types.js';
import { webMercator } from '../projection/webMercator.js';
import {
  resolution,
  resolutionAtLatitude,
  scaleDenominator,
  tileBounds,
  tileCenter,
  tileForPosition,
  tileFromPlane,
  tileNorthWestPlane,
  tilePlaneExtent,
  zoomForResolution,
  zoomForScaleDenominator,
} from './pyramid.js';
import { sameTile, tile, tileChildren } from './tile.js';

describe('resolution', () => {
  it('matches the documented zoom 0 constant', () => {
    expect(resolution(0)).toBeCloseTo(ZOOM_0_RESOLUTION_M_PER_PX, 6);
  });

  it('halves at every level', () => {
    for (let z = 1; z <= 20; z += 1) {
      expect(resolution(z)).toBeCloseTo(resolution(z - 1) / 2, 12);
    }
  });

  it('halves again when the tile is twice as large', () => {
    expect(resolution(5, 512)).toBeCloseTo(resolution(5, 256) / 2, 12);
  });

  it('refuses an invalid zoom or tile size', () => {
    expect(() => resolution(-1)).toThrow();
    expect(() => resolution(2, 0)).toThrow();
    try {
      resolution(2, -1);
    } catch (err) {
      expect(isGeoError(err, 'INVALID_RESOLUTION')).toBe(true);
    }
  });

  it('shrinks by cos(phi) away from the equator', () => {
    expect(resolutionAtLatitude(10, 0)).toBeCloseTo(resolution(10), 9);
    expect(resolutionAtLatitude(10, 60)).toBeCloseTo(resolution(10) * 0.5, 6);
  });

  it('clamps rather than throwing past the projection limit', () => {
    expect(Number.isFinite(resolutionAtLatitude(10, 89))).toBe(true);
    expect(resolutionAtLatitude(10, 89)).toBe(resolutionAtLatitude(10, WEB_MERCATOR_MAX_LATITUDE));
  });
});

describe('zoomForResolution', () => {
  it('inverts resolution exactly at integer levels', () => {
    for (let z = 0; z <= 20; z += 1) {
      expect(zoomForResolution(resolution(z))).toBeCloseTo(z, 9);
    }
  });

  it('does not round, so a caller can decide which way to go', () => {
    const between = (resolution(4) + resolution(5)) / 2;
    const z = zoomForResolution(between);
    expect(Number.isInteger(z)).toBe(false);
    expect(z).toBeGreaterThan(4);
    expect(z).toBeLessThan(5);
  });

  it('refuses a resolution that is not positive and finite', () => {
    for (const bad of [0, -1, Number.NaN, Infinity]) {
      expect(() => zoomForResolution(bad)).toThrow();
    }
  });
});

describe('scale denominator', () => {
  it('is the resolution divided by the standard pixel size', () => {
    for (const z of [0, 5, 12]) {
      expect(scaleDenominator(z)).toBeCloseTo(resolution(z) / OGC_PIXEL_SIZE_M, 6);
    }
  });

  it('inverts to the same zoom', () => {
    for (let z = 0; z <= 18; z += 1) {
      expect(zoomForScaleDenominator(scaleDenominator(z))).toBeCloseTo(z, 9);
    }
  });

  it('halves at every level, like the resolution it comes from', () => {
    expect(scaleDenominator(6)).toBeCloseTo(scaleDenominator(5) / 2, 6);
  });

  it('refuses a denominator that is not positive and finite', () => {
    expect(() => zoomForScaleDenominator(0)).toThrow();
    expect(() => zoomForScaleDenominator(Number.NaN)).toThrow();
  });
});

describe('tileFromPlane', () => {
  it('puts the plane origin at the middle of the world', () => {
    const { tile: t } = tileFromPlane({ x: 0, y: 0 }, 1);
    // At zoom 1 the origin is the shared corner of all four tiles; flooring
    // lands on the south-east one.
    expect(sameTile(t, tile(1, 1, 1))).toBe(true);
  });

  it('flips the plane northward y into the grid southward y', () => {
    // This is the one place the flip happens, so it is the one place to test it.
    const north = tileFromPlane({ x: 0, y: WEB_MERCATOR_EXTENT_M * 0.9 }, 2).tile;
    const south = tileFromPlane({ x: 0, y: -WEB_MERCATOR_EXTENT_M * 0.9 }, 2).tile;
    expect(north.y).toBeLessThan(south.y);
    expect(north.y).toBe(0);
    expect(south.y).toBe(3);
  });

  it('puts the north-west corner of the world in tile 0,0', () => {
    const corner = tileFromPlane({ x: -WEB_MERCATOR_EXTENT_M, y: WEB_MERCATOR_EXTENT_M }, 4);
    expect(sameTile(corner.tile, tile(0, 0, 4))).toBe(true);
    expect(corner.pixel.x).toBeCloseTo(0, 6);
    expect(corner.pixel.y).toBeCloseTo(0, 6);
  });

  it('reports a pixel offset inside the tile', () => {
    const { pixel } = tileFromPlane({ x: 12345, y: -54321 }, 8);
    expect(pixel.x).toBeGreaterThanOrEqual(0);
    expect(pixel.x).toBeLessThan(DEFAULT_TILE_SIZE_PX);
    expect(pixel.y).toBeGreaterThanOrEqual(0);
    expect(pixel.y).toBeLessThan(DEFAULT_TILE_SIZE_PX);
  });

  it('clamps a point outside the world into the edge tile', () => {
    const t = tileFromPlane({ x: WEB_MERCATOR_EXTENT_M * 2, y: 0 }, 3).tile;
    expect(t.x).toBe(7);
  });
});

describe('tileForPosition', () => {
  it('places well-known positions in the expected tile at low zoom', () => {
    expect(sameTile(tileForPosition(latLng(-0.1, 51.5), 0), tile(0, 0, 0))).toBe(true);
    // North-west quadrant of the world at zoom 1.
    expect(sameTile(tileForPosition(latLng(-0.1, 51.5), 1), tile(0, 0, 1))).toBe(true);
    // South-east quadrant.
    expect(sameTile(tileForPosition(latLng(151, -33), 1), tile(1, 1, 1))).toBe(true);
  });

  it('agrees with the tile whose bounds contain the position', () => {
    for (const p of [latLng(-74, 40.7), latLng(139.7, 35.7), latLng(18.4, -33.9)]) {
      for (const z of [3, 7, 12]) {
        const t = tileForPosition(p, z);
        const b = tileBounds(t);
        expect(p.lat).toBeLessThanOrEqual(b.north + 1e-9);
        expect(p.lat).toBeGreaterThanOrEqual(b.south - 1e-9);
        expect(p.lon).toBeLessThanOrEqual(b.east + 1e-9);
        expect(p.lon).toBeGreaterThanOrEqual(b.west - 1e-9);
      }
    }
  });

  it('clamps a polar latitude into the edge row rather than refusing', () => {
    expect(tileForPosition(latLng(0, 89.9), 4).y).toBe(0);
    expect(tileForPosition(latLng(0, -89.9), 4).y).toBe(15);
  });
});

describe('tile extents', () => {
  it('spans the whole world at zoom 0', () => {
    const b = tileBounds(tile(0, 0, 0));
    expect(b.west).toBeCloseTo(-180, 9);
    expect(b.east).toBeCloseTo(180, 9);
    expect(b.north).toBeCloseTo(WEB_MERCATOR_MAX_LATITUDE, 6);
    expect(b.south).toBeCloseTo(-WEB_MERCATOR_MAX_LATITUDE, 6);
  });

  it('has a north-west corner matching the plane extent', () => {
    const t = tile(5, 3, 4);
    expect(tileNorthWestPlane(t)).toEqual(tilePlaneExtent(t).northWest);
  });

  it('makes each row of tiles cover the full longitude range', () => {
    const z = 3;
    for (let x = 0; x < 2 ** z; x += 1) {
      const b = tileBounds(tile(x, 0, z));
      expect(b.east - b.west).toBeCloseTo(360 / 2 ** z, 6);
    }
  });

  it('joins each tile to its eastward neighbour without a gap', () => {
    const z = 4;
    for (let x = 0; x < 2 ** z - 1; x += 1) {
      expect(tileBounds(tile(x, 2, z)).east).toBeCloseTo(tileBounds(tile(x + 1, 2, z)).west, 9);
    }
  });

  it('ends the last column at the antimeridian rather than folding to -180', () => {
    expect(tileBounds(tile(3, 0, 2)).east).toBe(180);
  });

  it('makes tiles square on the plane', () => {
    const { northWest, southEast } = tilePlaneExtent(tile(9, 4, 5));
    expect(southEast.x - northWest.x).toBeCloseTo(northWest.y - southEast.y, 6);
  });

  it('centres a tile inside its own bounds', () => {
    for (const t of [tile(0, 0, 0), tile(3, 5, 4), tile(100, 200, 9)]) {
      const c = tileCenter(t);
      const b = tileBounds(t);
      expect(c.lat).toBeLessThan(b.north);
      expect(c.lat).toBeGreaterThan(b.south);
    }
  });

  it('divides a parent exactly among its four children', () => {
    const parent = tile(2, 1, 3);
    const pb = tileBounds(parent);
    const children = tileChildren(parent).map(tileBounds);
    expect(Math.min(...children.map((c) => c.west))).toBeCloseTo(pb.west, 9);
    expect(Math.max(...children.map((c) => c.north))).toBeCloseTo(pb.north, 9);
    expect(Math.min(...children.map((c) => c.south))).toBeCloseTo(pb.south, 9);
  });

  it('agrees with projecting the corner directly', () => {
    const t = tile(11, 7, 5);
    const nw = tilePlaneExtent(t).northWest;
    const b = tileBounds(t);
    expect(webMercator.forward({ lon: b.west, lat: b.north }).x).toBeCloseTo(nw.x, 3);
    expect(webMercator.forward({ lon: b.west, lat: b.north }).y).toBeCloseTo(nw.y, 3);
  });
});
