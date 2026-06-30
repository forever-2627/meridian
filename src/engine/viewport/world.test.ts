import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TILE_SIZE_PX,
  WEB_MERCATOR_EXTENT_M,
  WEB_MERCATOR_MAX_LATITUDE,
} from '../core/constants.js';
import { isGeoError } from '../core/errors.js';
import { latLng } from '../geodesy/types.js';
import { planePoint } from '../projection/types.js';
import { resolution } from '../tiling/pyramid.js';
import {
  planeToWorld,
  positionToWorld,
  worldAtZoom,
  worldPoint,
  worldResolution,
  worldSize,
  worldScale,
  worldToPlane,
  worldToPosition,
  wrapWorldX,
  shortestWorldDeltaX,
} from './world.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('worldSize', () => {
  it('is one tile at zoom zero', () => {
    expect(worldSize(0)).toBe(DEFAULT_TILE_SIZE_PX);
    expect(worldSize(0, 512)).toBe(512);
  });

  it('doubles with every level', () => {
    for (let z = 0; z < 20; z += 1) {
      expect(worldSize(z + 1)).toBeCloseTo(worldSize(z) * 2, 6);
    }
  });

  it('is continuous through fractional zooms', () => {
    expect(worldSize(3.5)).toBeGreaterThan(worldSize(3));
    expect(worldSize(3.5)).toBeLessThan(worldSize(4));
    expect(worldSize(3.5) ** 2).toBeCloseTo(worldSize(3) * worldSize(4), 3);
  });

  it('refuses a zoom that is not finite', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      try {
        worldSize(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'INVALID_ZOOM')).toBe(true);
      }
    }
  });

  it('refuses a zoom whose world would not be finite', () => {
    try {
      worldSize(2000);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_ZOOM')).toBe(true);
    }
  });

  it('refuses a tile size that is not positive', () => {
    for (const bad of [0, -256, Number.NaN]) {
      try {
        worldSize(4, bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('worldScale', () => {
  it('is one at the same zoom and two per level up', () => {
    expect(worldScale(5, 5)).toBe(1);
    expect(worldScale(5, 6)).toBe(2);
    expect(worldScale(6, 5)).toBe(0.5);
    expect(worldScale(3, 7)).toBe(16);
  });
});

describe('planeToWorld', () => {
  it('puts the north-west corner of the world at the origin', () => {
    const corner = planePoint(-WEB_MERCATOR_EXTENT_M, WEB_MERCATOR_EXTENT_M);
    for (const z of [0, 3, 11]) {
      const world = planeToWorld(corner, z);
      expect(world.x).toBeCloseTo(0, 6);
      expect(world.y).toBeCloseTo(0, 6);
    }
  });

  it('puts the south-east corner at the far edge', () => {
    const corner = planePoint(WEB_MERCATOR_EXTENT_M, -WEB_MERCATOR_EXTENT_M);
    const world = planeToWorld(corner, 5);
    expect(world.x).toBeCloseTo(worldSize(5), 6);
    expect(world.y).toBeCloseTo(worldSize(5), 6);
  });

  it('flips y: north is a smaller world y', () => {
    const north = planeToWorld(planePoint(0, 5_000_000), 6);
    const south = planeToWorld(planePoint(0, -5_000_000), 6);
    expect(north.y).toBeLessThan(south.y);
  });

  it('round trips through worldToPlane', () => {
    const next = lcg(2101);
    for (let i = 0; i < 300; i += 1) {
      const point = planePoint(
        (next() - 0.5) * 2 * WEB_MERCATOR_EXTENT_M,
        (next() - 0.5) * 2 * WEB_MERCATOR_EXTENT_M,
      );
      const z = next() * 20;
      const back = worldToPlane(planeToWorld(point, z), z);
      expect(back.x).toBeCloseTo(point.x, 3);
      expect(back.y).toBeCloseTo(point.y, 3);
    }
  });

  it('refuses coordinates that are not finite', () => {
    for (const bad of [planePoint(Number.NaN, 0), planePoint(0, Infinity)]) {
      try {
        planeToWorld(bad, 4);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
    try {
      worldToPlane(worldPoint(Number.NaN, 0), 4);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('positionToWorld', () => {
  it('puts the null island at the middle of the world', () => {
    for (const z of [0, 4, 9]) {
      const world = positionToWorld(latLng(0, 0), z);
      expect(world.x).toBeCloseTo(worldSize(z) / 2, 6);
      expect(world.y).toBeCloseTo(worldSize(z) / 2, 6);
    }
  });

  it('agrees with the tile grid: a position is inside the tile it belongs to', () => {
    const next = lcg(2111);
    for (let i = 0; i < 200; i += 1) {
      const point = latLng((next() - 0.5) * 360, (next() - 0.5) * 160);
      const z = 1 + Math.floor(next() * 12);
      const world = positionToWorld(point, z);
      const tileX = Math.floor(world.x / DEFAULT_TILE_SIZE_PX);
      const tileY = Math.floor(world.y / DEFAULT_TILE_SIZE_PX);
      expect(tileX).toBeGreaterThanOrEqual(0);
      expect(tileX).toBeLessThan(2 ** z);
      expect(tileY).toBeGreaterThanOrEqual(0);
      expect(tileY).toBeLessThan(2 ** z);
    }
  });

  it('clamps latitude to the Web Mercator limit instead of refusing it', () => {
    const limit = positionToWorld(latLng(0, WEB_MERCATOR_MAX_LATITUDE), 8);
    for (const lat of [86, 89, 90]) {
      expect(positionToWorld(latLng(0, lat), 8).y).toBeCloseTo(limit.y, 6);
    }
    expect(limit.y).toBeCloseTo(0, 6);
  });

  it('round trips through worldToPosition', () => {
    const next = lcg(2121);
    for (let i = 0; i < 400; i += 1) {
      const point = latLng((next() - 0.5) * 360, (next() - 0.5) * 2 * WEB_MERCATOR_MAX_LATITUDE);
      const z = next() * 18;
      const back = worldToPosition(positionToWorld(point, z), z);
      expect(back.lon).toBeCloseTo(point.lon, 6);
      expect(back.lat).toBeCloseTo(point.lat, 6);
    }
  });

  it('gives the same place whatever the tile size', () => {
    const point = latLng(-3.7, 40.4);
    const small = positionToWorld(point, 6, 256);
    const large = positionToWorld(point, 6, 512);
    expect(large.x / small.x).toBeCloseTo(2, 9);
    expect(large.y / small.y).toBeCloseTo(2, 9);
  });
});

describe('wrapWorldX', () => {
  it('leaves a value already inside the world alone', () => {
    expect(wrapWorldX(100, 2)).toBeCloseTo(100, 9);
  });

  it('folds a negative value to the east side', () => {
    const size = worldSize(2);
    expect(wrapWorldX(-10, 2)).toBeCloseTo(size - 10, 9);
    expect(wrapWorldX(-size - 10, 2)).toBeCloseTo(size - 10, 9);
  });

  it('folds a value past the edge back to the west side', () => {
    const size = worldSize(3);
    expect(wrapWorldX(size + 7, 3)).toBeCloseTo(7, 9);
    expect(wrapWorldX(size, 3)).toBeCloseTo(0, 9);
  });

  it('always lands inside the world', () => {
    const next = lcg(2131);
    const size = worldSize(5);
    for (let i = 0; i < 500; i += 1) {
      const folded = wrapWorldX((next() - 0.5) * 40 * size, 5);
      expect(folded).toBeGreaterThanOrEqual(0);
      expect(folded).toBeLessThan(size);
    }
  });
});

describe('shortestWorldDeltaX', () => {
  it('is the plain difference for two nearby points', () => {
    expect(shortestWorldDeltaX(100, 140, 4)).toBeCloseTo(40, 9);
    expect(shortestWorldDeltaX(140, 100, 4)).toBeCloseTo(-40, 9);
  });

  it('crosses the antimeridian rather than going back round the world', () => {
    const z = 4;
    const east = positionToWorld(latLng(179.5, 0), z);
    const west = positionToWorld(latLng(-179.5, 0), z);
    const delta = shortestWorldDeltaX(east.x, west.x, z);
    expect(Math.abs(delta)).toBeLessThan(worldSize(z) / 100);
    expect(delta).toBeGreaterThan(0);
  });

  it('stays inside half a world', () => {
    const next = lcg(2141);
    const size = worldSize(6);
    for (let i = 0; i < 500; i += 1) {
      const delta = shortestWorldDeltaX(next() * size, next() * size, 6);
      expect(delta).toBeGreaterThanOrEqual(-size / 2);
      expect(delta).toBeLessThan(size / 2);
    }
  });

  it('sends exactly antipodal points west', () => {
    const size = worldSize(3);
    expect(shortestWorldDeltaX(0, size / 2, 3)).toBeCloseTo(-size / 2, 9);
  });

  it('is antisymmetric except at the antipode', () => {
    const next = lcg(2151);
    const size = worldSize(7);
    for (let i = 0; i < 300; i += 1) {
      const a = next() * size;
      const b = next() * size;
      const forward = shortestWorldDeltaX(a, b, 7);
      const back = shortestWorldDeltaX(b, a, 7);
      expect(forward + back).toBeCloseTo(0, 6);
    }
  });
});

describe('worldAtZoom', () => {
  it('scales by a power of two', () => {
    const point = worldPoint(100, 200);
    expect(worldAtZoom(point, 4, 6)).toEqual({ x: 400, y: 800 });
    expect(worldAtZoom(point, 6, 4)).toEqual({ x: 25, y: 50 });
  });

  it('names the same position at either zoom', () => {
    const place = latLng(13.4, 52.5);
    const low = positionToWorld(place, 5);
    const lifted = worldAtZoom(low, 5, 12);
    const back = worldToPosition(lifted, 12);
    expect(back.lon).toBeCloseTo(place.lon, 9);
    expect(back.lat).toBeCloseTo(place.lat, 9);
  });
});

describe('worldResolution', () => {
  it('agrees with the tile pyramid', () => {
    for (const z of [0, 1, 5, 12, 19]) {
      expect(worldResolution(z)).toBeCloseTo(resolution(z), 9);
      expect(worldResolution(z, 512)).toBeCloseTo(resolution(z, 512), 9);
    }
  });

  it('halves with every level', () => {
    for (let z = 0; z < 18; z += 1) {
      expect(worldResolution(z + 1)).toBeCloseTo(worldResolution(z) / 2, 9);
    }
  });
});
