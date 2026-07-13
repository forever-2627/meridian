import { GeoError, require_ } from '../core/errors.js';
import { formatTile, tileAncestor, tileChildren, type Tile } from '../tiling/tile.js';
import { visibleTileSet, visibleTileZoom } from '../viewport/visible.js';
import type { Viewport } from '../viewport/camera.js';
import { keyFor, sourceServes, urlFor, type TileSource } from './template.js';
import type { TileCache } from './cache.js';

/** One tile to fetch, and why it is wanted before or after another. */
export interface Request {
  readonly tile: Tile;
  readonly key: string;
  readonly url: string;
  /** Pixels from the centre of the display. Lower is wanted sooner. */
  readonly priority: number;
}

/** What a frame needs: what to draw now, what to fetch, what to stop holding. */
export interface FetchPlan {
  readonly zoom: number;
  /** Everything on screen, whether it is held or not. */
  readonly needed: readonly Tile[];
  /** The ones already held, which the cache must not evict. */
  readonly held: readonly string[];
  /** The ones to ask for, most wanted first. */
  readonly requests: readonly Request[];
}

/** Where a tile's centre sits on screen, for ordering the queue. */
function distanceFromCentre(viewport: Viewport, t: Tile): number {
  const size = viewport.tileSize;
  const world = { x: (t.x + 0.5) * size, y: (t.y + 0.5) * size };
  const scale = viewport.worldSize / (size * 2 ** t.z);
  const at = viewport.worldToScreen({ x: world.x * scale, y: world.y * scale });
  return Math.hypot(at.x - viewport.width / 2, at.y - viewport.height / 2);
}

/**
 * The zoom to fetch at, which is not always the zoom the map is at.
 *
 * A source that stops at zoom 14 goes on being useful above it: its deepest
 * tiles are drawn larger. Clamping here rather than refusing is what lets a map
 * zoom past the end of its own imagery, which every map does.
 */
export function sourceZoomFor(source: TileSource, viewport: Viewport): number {
  const wanted = visibleTileZoom(viewport);
  return Math.min(source.maxZoom, Math.max(source.minZoom, wanted));
}

/**
 * What to fetch for a frame, nearest to the centre first.
 *
 * Ordering matters more than it looks: a burst of a hundred requests fills
 * whatever queue is underneath, and the tiles that arrive last are the ones
 * requested last. Reading order — left to right, top to bottom — fills the top
 * left corner while the reader is looking at the middle.
 */
export function planFetch(
  source: TileSource,
  viewport: Viewport,
  cache: TileCache<unknown>,
): FetchPlan {
  const zoom = sourceZoomFor(source, viewport);
  const needed = visibleTileSet(viewport, zoom);
  const held: string[] = [];
  const requests: Request[] = [];
  for (const t of needed) {
    if (!sourceServes(source, t)) continue;
    const key = keyFor(source, t);
    if (cache.has(key)) {
      held.push(key);
      continue;
    }
    requests.push({
      tile: t,
      key,
      url: urlFor(source, t),
      priority: distanceFromCentre(viewport, t),
    });
  }
  requests.sort(
    (a, b) => a.priority - b.priority || formatTile(a.tile).localeCompare(formatTile(b.tile)),
  );
  return { zoom, needed, held, requests };
}

/** Hold on to what is on screen, and let the cache dispose of the rest. */
export function pinPlan(cache: TileCache<unknown>, source: TileSource, plan: FetchPlan): void {
  cache.pinOnly(plan.needed.filter((t) => sourceServes(source, t)).map((t) => keyFor(source, t)));
}

/**
 * The ancestors of a tile that a source could serve, shallowest last.
 *
 * The substitute drawn while a tile is being fetched. An ancestor is always a
 * single tile and always covers the whole area, so it can be scaled up and
 * cropped with no seams — which is why it is tried before any set of children.
 */
export function ancestorsOf(source: TileSource, t: Tile): readonly Tile[] {
  const out: Tile[] = [];
  for (let levels = 1; t.z - levels >= source.minZoom; levels += 1) {
    const ancestor = tileAncestor(t, levels);
    if (ancestor === null) break;
    out.push(ancestor);
  }
  return out;
}

/** The nearest ancestor of a tile that is already held, or nothing. */
export function heldAncestor(source: TileSource, cache: TileCache<unknown>, t: Tile): Tile | null {
  for (const ancestor of ancestorsOf(source, t)) {
    if (cache.has(keyFor(source, ancestor))) return ancestor;
  }
  return null;
}

/** The four tiles one level deeper that together cover this one. */
export function childrenOf(source: TileSource, t: Tile): readonly Tile[] {
  return t.z + 1 > source.maxZoom ? [] : tileChildren(t);
}

/** Whether every child of a tile is held, so the four together can stand in for it. */
export function childrenAllHeld(source: TileSource, cache: TileCache<unknown>, t: Tile): boolean {
  const children = childrenOf(source, t);
  return children.length === 4 && children.every((child) => cache.has(keyFor(source, child)));
}

/** A patch of coverage to draw in place of a tile that has not arrived. */
export interface Substitute {
  readonly tile: Tile;
  /** The tiles to draw, each with the part of the target it covers. */
  readonly parts: readonly Tile[];
  /** Whether the parts cover the target completely. */
  readonly complete: boolean;
}

/**
 * The best available stand-in for a tile that is not held.
 *
 * Specified in `docs/sources.md` and not built. What is missing is the search
 * itself: descending the pyramid for held descendants, stopping where a subtree
 * is fully covered, falling back to the shallowest held ancestor for whatever is
 * left, and reporting whether the result covers the target or leaves holes in
 * it.
 */
export function substituteFor(source: TileSource, cache: TileCache<unknown>, t: Tile): Substitute {
  void source;
  void cache;
  throw new GeoError('NOT_IMPLEMENTED', 'tile substitution is specified but not implemented', {
    tile: formatTile(t),
  });
}

/** How many of a frame's tiles are already held, from nothing to everything. */
export function coverageOf(plan: FetchPlan): number {
  const total = plan.held.length + plan.requests.length;
  return total === 0 ? 1 : plan.held.length / total;
}

/** The plan's requests capped at a number, which is how many a browser will run. */
export function firstRequests(plan: FetchPlan, limit: number): readonly Request[] {
  require_(
    Number.isInteger(limit) && limit >= 0,
    'MALFORMED_INPUT',
    'a request limit is a whole number of requests',
    { limit },
  );
  return plan.requests.slice(0, limit);
}
