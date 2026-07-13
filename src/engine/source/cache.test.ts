import { describe, expect, it } from 'vitest';
import { TileCache, hitRate } from './cache.js';

function filled(count: number, budget = 100): TileCache<number> {
  const cache = new TileCache<number>({ budget });
  for (let i = 0; i < count; i += 1) cache.set(`k${i}`, i, 1);
  return cache;
}

describe('TileCache', () => {
  it('gives back what it was given', () => {
    const cache = filled(3);
    expect(cache.get('k1')).toBe(1);
    expect(cache.size).toBe(3);
  });

  it('gives back nothing for a key it never held', () => {
    expect(filled(3).get('absent')).toBeNull();
  });

  it('counts hits and misses', () => {
    const cache = filled(2);
    cache.get('k0');
    cache.get('k0');
    cache.get('absent');
    expect(cache.statistics.hits).toBe(2);
    expect(cache.statistics.misses).toBe(1);
    expect(hitRate(cache)).toBeCloseTo(2 / 3, 12);
  });

  it('reports no hit rate at all before it is used', () => {
    expect(hitRate(filled(3))).toBe(0);
  });

  it('replaces a key rather than holding it twice', () => {
    const cache = filled(1);
    cache.set('k0', 99, 1);
    expect(cache.size).toBe(1);
    expect(cache.peek('k0')).toBe(99);
    expect(cache.load).toBe(1);
  });

  it('counts the weight it holds, not the entries', () => {
    const cache = new TileCache<number>({ budget: 100 });
    cache.set('a', 1, 30);
    cache.set('b', 2, 12);
    expect(cache.load).toBe(42);
  });
});

describe('eviction', () => {
  it('drops the least recently used when the budget is passed', () => {
    const cache = new TileCache<number>({ budget: 3 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('d', 4);
    expect(cache.has('a')).toBe(false);
    expect(cache.keys()).toEqual(['b', 'c', 'd']);
  });

  it('counts a read as a use', () => {
    const cache = new TileCache<number>({ budget: 3 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.get('a');
    cache.set('d', 4);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
  });

  it('does not count a peek as a use', () => {
    const cache = new TileCache<number>({ budget: 3 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.peek('a');
    cache.set('d', 4);
    expect(cache.has('a')).toBe(false);
  });

  it('respects a count limit as well as a weight one', () => {
    const cache = new TileCache<number>({ budget: 1000, capacity: 2 });
    cache.set('a', 1, 1);
    cache.set('b', 2, 1);
    cache.set('c', 3, 1);
    expect(cache.size).toBe(2);
    expect(cache.has('a')).toBe(false);
  });

  it('makes room for one heavy entry by dropping several light ones', () => {
    const cache = new TileCache<number>({ budget: 10 });
    for (let i = 0; i < 10; i += 1) cache.set(`k${i}`, i, 1);
    cache.set('big', 99, 8);
    expect(cache.load).toBeLessThanOrEqual(10);
    expect(cache.has('big')).toBe(true);
    expect(cache.has('k0')).toBe(false);
  });

  it('refuses an entry that could never fit, rather than emptying itself for it', () => {
    const cache = filled(3, 10);
    expect(() => cache.set('huge', 0, 11)).toThrow(/never fit/);
    expect(cache.size).toBe(3);
  });

  it('counts what it has evicted', () => {
    const cache = new TileCache<number>({ budget: 2 });
    for (let i = 0; i < 5; i += 1) cache.set(`k${i}`, i);
    expect(cache.statistics.evicted).toBe(3);
  });

  it('names what would go next', () => {
    const cache = filled(3);
    expect(cache.nextToEvict()).toBe('k0');
    cache.get('k0');
    expect(cache.nextToEvict()).toBe('k1');
  });
});

describe('pinning', () => {
  it('keeps a pinned entry through a flood of arrivals', () => {
    const cache = new TileCache<number>({ budget: 4 });
    cache.set('keep', 1);
    cache.pinOnly(['keep']);
    for (let i = 0; i < 50; i += 1) cache.set(`k${i}`, i);
    expect(cache.has('keep')).toBe(true);
  });

  it('replaces the pinned set rather than adding to it', () => {
    const cache = filled(3);
    cache.pinOnly(['k0', 'k1']);
    expect(cache.pinnedCount).toBe(2);
    cache.pinOnly(['k2']);
    expect(cache.isPinned('k0')).toBe(false);
    expect(cache.isPinned('k2')).toBe(true);
  });

  it('lets an entry go once it is unpinned', () => {
    const cache = new TileCache<number>({ budget: 2 });
    cache.set('keep', 1);
    cache.pinOnly(['keep']);
    cache.set('a', 2);
    cache.set('b', 3);
    expect(cache.has('keep')).toBe(true);
    cache.pinOnly([]);
    cache.set('c', 4);
    expect(cache.has('keep')).toBe(false);
  });

  it('goes over budget rather than putting a hole in the map', () => {
    const cache = new TileCache<number>({ budget: 2 });
    for (let i = 0; i < 6; i += 1) cache.set(`k${i}`, i);
    cache.pinOnly(cache.keys());
    for (const key of cache.keys()) expect(cache.has(key)).toBe(true);
    expect(cache.nextToEvict()).toBeNull();
    // The arrival is spared from its own trim, so it lands and the cache sits
    // over budget until something is unpinned.
    cache.set('more', 9);
    expect(cache.has('more')).toBe(true);
    expect(cache.load).toBeGreaterThan(cache.budget);
    expect(cache.nextToEvict()).toBe('more');
  });

  it('evicts nothing at all when everything is pinned', () => {
    const cache = new TileCache<number>({ budget: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.pinOnly(['a', 'b']);
    const before = cache.statistics.evicted;
    cache.set('c', 3);
    expect(cache.statistics.evicted).toBe(before);
  });

  it('forgets a pinned key when it is deleted outright', () => {
    const cache = filled(2);
    cache.pinOnly(['k0']);
    expect(cache.delete('k0')).toBe(true);
    expect(cache.isPinned('k0')).toBe(false);
    expect(cache.load).toBe(1);
  });

  it('deletes nothing for a key it never held', () => {
    expect(filled(2).delete('absent')).toBe(false);
  });

  it('empties completely, pins and all', () => {
    const cache = filled(3);
    cache.pinOnly(['k0']);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.load).toBe(0);
    expect(cache.pinnedCount).toBe(0);
  });
});

describe('the limits themselves', () => {
  it('refuses a budget that is not positive', () => {
    expect(() => new TileCache({ budget: 0 })).toThrow(/positive budget/);
    expect(() => new TileCache({ budget: Number.NaN })).toThrow(/positive budget/);
  });

  it('refuses a capacity that is not a whole number of entries', () => {
    expect(() => new TileCache({ budget: 10, capacity: 0 })).toThrow(/capacity/);
    expect(() => new TileCache({ budget: 10, capacity: 2.5 })).toThrow(/capacity/);
  });

  it('refuses a weight that is not a number', () => {
    expect(() => new TileCache({ budget: 10 }).set('a', 1, -1)).toThrow(/non-negative/);
  });

  it('holds weightless entries up to the count limit', () => {
    const cache = new TileCache<number>({ budget: 10, capacity: 3 });
    for (let i = 0; i < 8; i += 1) cache.set(`k${i}`, i, 0);
    expect(cache.size).toBe(3);
    expect(cache.load).toBe(0);
  });
});

describe('the arrival is spared its own trim', () => {
  it('keeps a tile fetched for the next frame', () => {
    const cache = new TileCache<number>({ budget: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.pinOnly(['a', 'b']);
    cache.set('arriving', 3);
    expect(cache.has('arriving')).toBe(true);
  });

  it('drops it as soon as anything else arrives behind it', () => {
    const cache = new TileCache<number>({ budget: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.pinOnly(['a', 'b']);
    cache.set('first', 3);
    cache.set('second', 4);
    expect(cache.has('first')).toBe(false);
    expect(cache.has('second')).toBe(true);
  });
});
