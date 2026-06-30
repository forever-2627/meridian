import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { boundsContain, crossesAntimeridian, latLng } from '../geodesy/types.js';
import { tileForPosition } from '../tiling/pyramid.js';
import { isValidTile } from '../tiling/tile.js';
import { Viewport, screenPoint } from './camera.js';
import {
  MAX_VISIBLE_TILES,
  coversWholeWorld,
  viewportBounds,
  visibleTileCount,
  visibleTileZoom,
  visibleTileSet,
  visibleTiles,
  visibleWorldBox,
} from './visible.js';
import { worldSize } from './world.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function view(changes: Partial<ConstructorParameters<typeof Viewport>[0]> = {}): Viewport {
  return new Viewport({
    centre: latLng(2.35, 48.86),
    zoom: 12,
    width: 800,
    height: 600,
    ...changes,
  });
}

describe('visibleWorldBox', () => {
  it('is the display itself when the map is north up', () => {
    const box = visibleWorldBox(view());
    expect(box.maxX - box.minX).toBeCloseTo(800, 6);
    expect(box.maxY - box.minY).toBeCloseTo(600, 6);
  });

  it('is centred on the centre', () => {
    const camera = view({ bearing: 27 });
    const box = visibleWorldBox(camera);
    expect((box.minX + box.maxX) / 2).toBeCloseTo(camera.centreWorld.x, 6);
    expect((box.minY + box.maxY) / 2).toBeCloseTo(camera.centreWorld.y, 6);
  });

  it('grows to the turned rectangle under a bearing', () => {
    const box = visibleWorldBox(view({ bearing: 45 }));
    const expected = (800 + 600) / Math.SQRT2;
    expect(box.maxX - box.minX).toBeCloseTo(expected, 4);
    expect(box.maxY - box.minY).toBeCloseTo(expected, 4);
  });

  it('is the display again after a half turn', () => {
    const box = visibleWorldBox(view({ bearing: 180 }));
    expect(box.maxX - box.minX).toBeCloseTo(800, 4);
    expect(box.maxY - box.minY).toBeCloseTo(600, 4);
  });

  it('runs past both edges of the world at low zoom', () => {
    const camera = view({ zoom: 0 });
    const box = visibleWorldBox(camera);
    expect(box.minX).toBeLessThan(0);
    expect(box.maxX).toBeGreaterThan(worldSize(0));
  });
});

describe('coversWholeWorld', () => {
  it('does at zoom zero on a display wider than a tile', () => {
    expect(coversWholeWorld(view({ zoom: 0 }))).toBe(true);
  });

  it('does not at a city zoom', () => {
    expect(coversWholeWorld(view({ zoom: 12 }))).toBe(false);
  });

  it('turns over between the two', () => {
    const zooms = [0, 1, 2, 3, 4].map((zoom) => coversWholeWorld(view({ zoom })));
    expect(zooms.filter((covered) => covered).length).toBeGreaterThan(0);
    expect(zooms[zooms.length - 1]).toBe(false);
  });
});

describe('viewportBounds', () => {
  it('holds the centre', () => {
    const camera = view();
    expect(boundsContain(viewportBounds(camera), camera.centre)).toBe(true);
  });

  it('reads the display edges exactly when the map is north up', () => {
    const camera = view();
    const box = viewportBounds(camera);
    expect(box.west).toBeCloseTo(camera.unproject(screenPoint(0, 0)).lon, 9);
    expect(box.east).toBeCloseTo(camera.unproject(screenPoint(800, 0)).lon, 9);
    expect(box.north).toBeCloseTo(camera.unproject(screenPoint(0, 0)).lat, 9);
    expect(box.south).toBeCloseTo(camera.unproject(screenPoint(0, 600)).lat, 9);
  });

  it('holds everything on screen', () => {
    const next = lcg(4101);
    for (const bearing of [0, 33, 140, 300]) {
      const camera = view({ bearing, zoom: 9 });
      const box = viewportBounds(camera);
      for (let i = 0; i < 100; i += 1) {
        const point = camera.unproject(screenPoint(next() * 800, next() * 600));
        expect(boundsContain(box, point)).toBe(true);
      }
    }
  });

  it('over-covers under a bearing, which is why it is not a hit test', () => {
    const camera = view({ bearing: 45, zoom: 10 });
    const box = viewportBounds(camera);
    const corner = latLng(box.west, box.north);
    expect(boundsContain(box, corner)).toBe(true);
    expect(camera.containsPosition(corner)).toBe(false);
  });

  it('crosses the antimeridian rather than spanning the world backwards', () => {
    const camera = view({ centre: latLng(179.99, 0), zoom: 10 });
    const box = viewportBounds(camera);
    expect(crossesAntimeridian(box)).toBe(true);
    expect(box.west).toBeGreaterThan(179);
    expect(box.east).toBeLessThan(-179);
  });

  it('is the whole world when the display holds a copy of it', () => {
    const box = viewportBounds(view({ zoom: 0 }));
    expect(box.west).toBe(-180);
    expect(box.east).toBe(180);
  });
});

describe('visibleTileZoom', () => {
  it('rounds to the nearest level', () => {
    expect(visibleTileZoom(view({ zoom: 7.4 }))).toBe(7);
    expect(visibleTileZoom(view({ zoom: 7.6 }))).toBe(8);
    expect(visibleTileZoom(view({ zoom: 12 }))).toBe(12);
  });

  it('never goes below zero', () => {
    expect(visibleTileZoom(view({ zoom: 0 }))).toBe(0);
  });
});

describe('visibleTiles', () => {
  it('returns valid tiles at the requested zoom', () => {
    for (const entry of visibleTiles(view({ zoom: 9 }))) {
      expect(isValidTile(entry.tile)).toBe(true);
      expect(entry.tile.z).toBe(9);
    }
  });

  it('agrees with its own count', () => {
    for (const bearing of [0, 40, 200]) {
      for (const zoom of [3, 7.5, 14]) {
        const camera = view({ bearing, zoom });
        expect(visibleTiles(camera).length).toBe(visibleTileCount(camera));
      }
    }
  });

  it('covers every position on screen', () => {
    // The independent check: for a sample of screen pixels, the tile the pyramid
    // says that position belongs to has to be one of the tiles listed.
    const next = lcg(4201);
    for (const bearing of [0, 61]) {
      const camera = view({ bearing, zoom: 11 });
      const z = visibleTileZoom(camera);
      const listed = new Set(visibleTileSet(camera, z).map((t) => `${t.z}/${t.x}/${t.y}`));
      for (let i = 0; i < 300; i += 1) {
        const point = camera.unproject(screenPoint(next() * 800, next() * 600));
        const owner = tileForPosition(point, z);
        expect(listed.has(`${owner.z}/${owner.x}/${owner.y}`)).toBe(true);
      }
    }
  });

  it('does not cover much more than the display needs', () => {
    // Eight hundred by six hundred pixels is between six and twelve 256-pixel
    // tiles; a picker returning far more than that is covering the wrong thing.
    expect(visibleTiles(view({ zoom: 12 })).length).toBeLessThanOrEqual(20);
  });

  it('is row-major from the north-west', () => {
    const tiles = visibleTiles(view({ zoom: 12 })).map((entry) => entry.tile);
    for (let i = 1; i < tiles.length; i += 1) {
      const previous = tiles[i - 1];
      const current = tiles[i];
      if (previous === undefined || current === undefined) continue;
      expect(current.y >= previous.y).toBe(true);
    }
  });

  it('gives every tile the copy of the world it belongs to', () => {
    const entries = visibleTiles(view({ zoom: 0 }));
    const copies = new Set(entries.map((entry) => entry.worldCopy));
    expect(copies.size).toBeGreaterThan(1);
    expect(copies.has(0)).toBe(true);
    for (const entry of entries) expect(isValidTile(entry.tile)).toBe(true);
  });

  it('lists the same tile once per world copy', () => {
    const entries = visibleTiles(view({ zoom: 0 }));
    expect(visibleTileSet(view({ zoom: 0 })).length).toBeLessThan(entries.length);
  });

  it('uses only world copy zero when the world does not repeat', () => {
    for (const entry of visibleTiles(view({ zoom: 12 }))) {
      expect(entry.worldCopy).toBe(0);
    }
  });

  it('clamps the rows to the grid at the top of the world', () => {
    const camera = view({ centre: latLng(0, 85), zoom: 2 });
    for (const entry of visibleTiles(camera)) {
      expect(entry.tile.y).toBeGreaterThanOrEqual(0);
      expect(entry.tile.y).toBeLessThan(4);
    }
  });

  it('refuses a frame asking for more tiles than the ceiling', () => {
    try {
      visibleTiles(view({ zoom: 2 }), 18);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      expect(MAX_VISIBLE_TILES).toBeGreaterThan(1000);
    }
  });

  it('counts without building, so a caller can refuse first', () => {
    expect(visibleTileCount(view({ zoom: 2 }), 18)).toBeGreaterThan(MAX_VISIBLE_TILES);
  });

  it('refuses a zoom outside the pyramid', () => {
    try {
      visibleTiles(view(), -1);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_ZOOM')).toBe(true);
    }
  });
});
