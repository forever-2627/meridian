import { require_ } from '../core/errors.js';

/** Something held, with what it cost to hold it. */
export interface Held<T> {
  readonly key: string;
  readonly value: T;
  /** What this occupies, in whatever unit the budget is counted in. */
  readonly weight: number;
}

export interface CacheOptions {
  /** The total weight the cache may hold before it starts evicting. */
  readonly budget: number;
  /** The most entries it may hold, whatever they weigh. */
  readonly capacity?: number;
}

/**
 * A least-recently-used cache with a weight budget and a set of pinned keys.
 *
 * Two limits rather than one: a count and a weight. A tile cache bounded only by
 * weight holds an unbounded number of failures, since a recorded miss weighs
 * nothing, and one bounded only by count holds an unbounded number of bytes when
 * the tiles are large.
 *
 * Pinning is what makes it usable for a map. The tiles currently on screen must
 * survive whatever else is being fetched, and a plain LRU will happily evict the
 * tile it is about to draw if enough tiles arrive in one burst — which is
 * exactly what a fast pan is.
 */
export class TileCache<T> {
  readonly budget: number;
  readonly capacity: number;
  /** Insertion order is recency order: re-reading a key moves it to the end. */
  private readonly held = new Map<string, Held<T>>();
  private readonly pinned = new Set<string>();
  private weight = 0;
  private hits = 0;
  private misses = 0;
  private evicted = 0;

  constructor(options: CacheOptions) {
    require_(
      Number.isFinite(options.budget) && options.budget > 0,
      'MALFORMED_INPUT',
      'a cache needs a positive budget',
      { budget: options.budget },
    );
    const capacity = options.capacity ?? Number.MAX_SAFE_INTEGER;
    require_(
      Number.isInteger(capacity) && capacity > 0,
      'MALFORMED_INPUT',
      'a cache capacity is a whole number of entries',
      { capacity },
    );
    this.budget = options.budget;
    this.capacity = capacity;
  }

  get size(): number {
    return this.held.size;
  }

  /** The total weight currently held, pinned entries included. */
  get load(): number {
    return this.weight;
  }

  get statistics(): { readonly hits: number; readonly misses: number; readonly evicted: number } {
    return { hits: this.hits, misses: this.misses, evicted: this.evicted };
  }

  has(key: string): boolean {
    return this.held.has(key);
  }

  /**
   * Read a key, counting the read.
   *
   * A hit moves the entry to the most-recent end. Reading without doing that
   * would leave the recency order recording only when things arrived, which is
   * insertion order under another name.
   */
  get(key: string): T | null {
    const entry = this.held.get(key);
    if (entry === undefined) {
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    this.held.delete(key);
    this.held.set(key, entry);
    return entry.value;
  }

  /** Read without counting it, and without moving the entry. */
  peek(key: string): T | null {
    return this.held.get(key)?.value ?? null;
  }

  /**
   * Hold something, evicting until it fits.
   *
   * An entry heavier than the whole budget is refused rather than admitted after
   * emptying the cache for it. Admitting it would evict everything and then be
   * evicted itself by the next arrival, so the cache spends its whole life
   * empty.
   */
  set(key: string, value: T, weight = 1): void {
    require_(
      Number.isFinite(weight) && weight >= 0,
      'MALFORMED_INPUT',
      'a weight is a non-negative number',
      { key, weight },
    );
    require_(weight <= this.budget, 'MALFORMED_INPUT', 'this will never fit in the budget', {
      key,
      weight,
      budget: this.budget,
    });
    const existing = this.held.get(key);
    if (existing !== undefined) {
      this.weight -= existing.weight;
      this.held.delete(key);
    }
    this.held.set(key, { key, value, weight });
    this.weight += weight;
    // Spared from its own trim. Without that, a cache whose every other entry
    // is pinned evicts each arrival the instant it lands, so a tile fetched for
    // the very next frame is thrown away before anything can pin it, and the
    // fetch runs again on that frame. It is the most-recently-used entry in any
    // case, which is the last thing an ordering by recency should drop.
    this.trim(key);
  }

  /** Forget a key, whether it was pinned or not. */
  delete(key: string): boolean {
    const entry = this.held.get(key);
    if (entry === undefined) return false;
    this.weight -= entry.weight;
    this.held.delete(key);
    this.pinned.delete(key);
    return true;
  }

  /** Keep exactly these keys from being evicted, releasing whatever was pinned before. */
  pinOnly(keys: Iterable<string>): void {
    this.pinned.clear();
    for (const key of keys) this.pinned.add(key);
    this.trim();
  }

  isPinned(key: string): boolean {
    return this.pinned.has(key);
  }

  get pinnedCount(): number {
    return this.pinned.size;
  }

  /** The keys held, least recently used first. */
  keys(): readonly string[] {
    return [...this.held.keys()];
  }

  /** The key that would go next, or null when everything left is pinned. */
  nextToEvict(): string | null {
    return this.candidate(null);
  }

  /** The least recently used key that may be evicted, sparing one. */
  private candidate(spare: string | null): string | null {
    for (const key of this.held.keys()) {
      if (key !== spare && !this.pinned.has(key)) return key;
    }
    return null;
  }

  clear(): void {
    this.held.clear();
    this.pinned.clear();
    this.weight = 0;
  }

  /**
   * Evict until both limits are met, or until only pinned entries are left.
   *
   * Over budget with everything pinned is a state the cache holds rather than
   * refuses: dropping a tile that is on screen to satisfy an accounting limit
   * puts a hole in the map, and the limit is a target for memory use rather than
   * a promise about it.
   */
  private trim(spare: string | null = null): void {
    while (this.weight > this.budget || this.held.size > this.capacity) {
      const key = this.candidate(spare);
      if (key === null) return;
      const entry = this.held.get(key);
      if (entry === undefined) return;
      this.weight -= entry.weight;
      this.held.delete(key);
      this.evicted += 1;
    }
  }
}

/** How well a cache is serving, from nothing to everything. */
export function hitRate(cache: TileCache<unknown>): number {
  const { hits, misses } = cache.statistics;
  return hits + misses === 0 ? 0 : hits / (hits + misses);
}
