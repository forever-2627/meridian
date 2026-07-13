import { describe, expect, it } from 'vitest';
import { latLng } from '../../engine/geodesy/types.js';
import { formatTile, tile } from '../tiling/tile.js';
import { Viewport } from '../viewport/camera.js';
import { TileCache } from './cache.js';
import {
  ancestorsOf,
  childrenAllHeld,
  childrenOf,
  coverageOf,
  firstRequests,
  heldAncestor,
  pinPlan,
  planFetch,
  sourceZoomFor,
} from './plan.js';
import { keyFor, tileSource } from './template.js';

const SOURCE = tileSource('base', 'https://h/{z}/{x}/{y}.png', { minZoom: 2, maxZoom: 14 });

function view(zoom = 8, width = 500, height = 400): Viewport {
  return new Viewport({ centre: latLng(-0.1276, 51.5072), zoom, width, height });
}

function cache(): TileCache<number> {
  return new TileCache<number>({ budget: 10000 });
}

describe('sourceZoomFor', () => {
  it('follows the display inside the range', () => {
    expect(sourceZoomFor(SOURCE, view(9))).toBe(9);
  });

  it('stops at the deepest zoom the source has', () => {
    expect(sourceZoomFor(SOURCE, view(18))).toBe(14);
  });

  it('stops at the shallowest, so the map is never blank at the top', () => {
    expect(sourceZoomFor(SOURCE, view(0))).toBe(2);
  });
});

describe('planFetch', () => {
  it('asks for the tiles on screen', () => {
    const plan = planFetch(SOURCE, view(), cache());
    expect(plan.requests.length).toBeGreaterThan(0);
    expect(plan.requests).toHaveLength(plan.needed.length);
    expect(plan.held).toHaveLength(0);
  });

  it('asks for nothing it already holds', () => {
    const held = cache();
    const plan = planFetch(SOURCE, view(), held);
    for (const request of plan.requests) held.set(request.key, 1);
    const again = planFetch(SOURCE, view(), held);
    expect(again.requests).toHaveLength(0);
    expect(again.held).toHaveLength(plan.needed.length);
  });

  it('gives every request the url its source would', () => {
    for (const request of planFetch(SOURCE, view(), cache()).requests) {
      expect(request.url).toBe(
        `https://h/${request.tile.z}/${request.tile.x}/${request.tile.y}.png`,
      );
    }
  });

  it('wants the middle of the display before the corners', () => {
    const plan = planFetch(SOURCE, view(), cache());
    const priorities = plan.requests.map((request) => request.priority);
    for (let i = 1; i < priorities.length; i += 1) {
      expect(priorities[i] as number).toBeGreaterThanOrEqual(priorities[i - 1] as number);
    }
  });

  it('settles a tie by the tile, so two runs plan the same order', () => {
    const first = planFetch(SOURCE, view(), cache()).requests.map((r) => formatTile(r.tile));
    const second = planFetch(SOURCE, view(), cache()).requests.map((r) => formatTile(r.tile));
    expect(first).toEqual(second);
  });

  it('fetches at the clamped zoom past the end of the imagery', () => {
    const plan = planFetch(SOURCE, view(17), cache());
    expect(plan.zoom).toBe(14);
    for (const t of plan.needed) expect(t.z).toBe(14);
  });

  it('reports how much of the frame it already has', () => {
    const held = cache();
    const plan = planFetch(SOURCE, view(), held);
    expect(coverageOf(plan)).toBe(0);
    const half = Math.floor(plan.requests.length / 2);
    for (let i = 0; i < half; i += 1) held.set((plan.requests[i] as { key: string }).key, 1);
    expect(coverageOf(planFetch(SOURCE, view(), held))).toBeCloseTo(half / plan.requests.length, 6);
  });

  it('reports a frame needing nothing as fully covered', () => {
    expect(coverageOf({ zoom: 4, needed: [], held: [], requests: [] })).toBe(1);
  });
});

describe('firstRequests', () => {
  it('takes as many as a browser will run at once', () => {
    const plan = planFetch(SOURCE, view(), cache());
    expect(firstRequests(plan, 6)).toHaveLength(6);
    expect(firstRequests(plan, 6)[0]).toBe(plan.requests[0]);
  });

  it('takes everything when the limit is past the end', () => {
    const plan = planFetch(SOURCE, view(), cache());
    expect(firstRequests(plan, 10000)).toHaveLength(plan.requests.length);
  });

  it('refuses a limit that is not a whole number of requests', () => {
    const plan = planFetch(SOURCE, view(), cache());
    expect(() => firstRequests(plan, -1)).toThrow(/whole number/);
  });
});

describe('pinPlan', () => {
  it('pins what is on screen and nothing else', () => {
    const held = cache();
    held.set('stale', 1);
    const plan = planFetch(SOURCE, view(), held);
    pinPlan(held, SOURCE, plan);
    expect(held.isPinned('stale')).toBe(false);
    for (const t of plan.needed) expect(held.isPinned(keyFor(SOURCE, t))).toBe(true);
  });

  it('keeps a frame through a flood of arrivals', () => {
    const small = new TileCache<number>({ budget: 4 });
    const plan = planFetch(SOURCE, view(4, 300, 300), small);
    for (const t of plan.needed) small.set(keyFor(SOURCE, t), 1);
    pinPlan(small, SOURCE, plan);
    for (let i = 0; i < 200; i += 1) small.set(`noise${i}`, i);
    for (const t of plan.needed) expect(small.has(keyFor(SOURCE, t))).toBe(true);
  });
});

describe('the pyramid around a tile', () => {
  it('lists the ancestors a source could serve, deepest first', () => {
    const ancestors = ancestorsOf(SOURCE, tile(5, 9, 6));
    expect(ancestors.map((t) => t.z)).toEqual([5, 4, 3, 2]);
  });

  it('lists none for a tile at the top of the range', () => {
    expect(ancestorsOf(SOURCE, tile(0, 0, 2))).toEqual([]);
  });

  it('finds the nearest held ancestor, not the shallowest', () => {
    const held = cache();
    held.set(keyFor(SOURCE, tile(0, 0, 2)), 1);
    held.set(keyFor(SOURCE, tile(1, 2, 4)), 1);
    expect(heldAncestor(SOURCE, held, tile(5, 9, 6))?.z).toBe(4);
  });

  it('finds no ancestor when none is held', () => {
    expect(heldAncestor(SOURCE, cache(), tile(5, 9, 6))).toBeNull();
  });

  it('gives the four children that cover a tile', () => {
    expect(childrenOf(SOURCE, tile(1, 1, 5))).toHaveLength(4);
  });

  it('gives none past the deepest zoom the source has', () => {
    expect(childrenOf(SOURCE, tile(1, 1, 14))).toEqual([]);
  });

  it('needs all four children before they can stand in', () => {
    const held = cache();
    const parent = tile(1, 1, 5);
    const children = childrenOf(SOURCE, parent);
    for (const child of children.slice(0, 3)) held.set(keyFor(SOURCE, child), 1);
    expect(childrenAllHeld(SOURCE, held, parent)).toBe(false);
    held.set(keyFor(SOURCE, children[3] as never), 1);
    expect(childrenAllHeld(SOURCE, held, parent)).toBe(true);
  });

  it('cannot be covered by children past the deepest zoom', () => {
    expect(childrenAllHeld(SOURCE, cache(), tile(1, 1, 14))).toBe(false);
  });
});
