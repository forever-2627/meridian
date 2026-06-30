import { require_ } from '../core/errors.js';
import { bounds, type Bounds } from '../geodesy/types.js';
import { assertZoom, tile, type Tile } from '../tiling/tile.js';
import type { Viewport } from './camera.js';
import { worldPoint, worldSize, worldToPosition, wrapWorldX } from './world.js';

/**
 * The extent of the display in world pixels at some zoom.
 *
 * `x` is unwrapped and may be negative or past the east edge of the world: a
 * display wider than the world at low zoom really does see several copies of it,
 * and which copy is which is the question the tile picker has to answer.
 */
export interface WorldBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** A tile to draw, and which copy of the world it belongs to. */
export interface VisibleTile {
  readonly tile: Tile;
  /** 0 for the copy holding the centre, -1 one world west, +1 one world east. */
  readonly worldCopy: number;
}

/**
 * A ceiling on what one frame may ask for.
 *
 * Reaching it means a caller asked for a zoom far below the viewport's own,
 * which is a mistake rather than a heavy frame; refusing says so while the
 * stack still shows who asked.
 */
export const MAX_VISIBLE_TILES = 65536;

/** The display's extent in world pixels at the viewport's own zoom. */
export function visibleWorldBox(viewport: Viewport): WorldBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const corner of viewport.corners()) {
    const world = viewport.screenToWorld(corner);
    if (world.x < minX) minX = world.x;
    if (world.y < minY) minY = world.y;
    if (world.x > maxX) maxX = world.x;
    if (world.y > maxY) maxY = world.y;
  }
  return { minX, minY, maxX, maxY };
}

/** Whether the display shows at least one whole copy of the world. */
export function coversWholeWorld(viewport: Viewport): boolean {
  const box = visibleWorldBox(viewport);
  return box.maxX - box.minX >= worldSize(viewport.zoom, viewport.tileSize);
}

/**
 * The smallest geographic box containing everything on screen.
 *
 * Under a bearing the visible region is a turned rectangle and this is its
 * bounding box, which is bigger. That makes it the right answer to "what might I
 * need" and the wrong one to "is this on screen", which is `containsPosition`.
 */
export function viewportBounds(viewport: Viewport): Bounds {
  const box = visibleWorldBox(viewport);
  const size = worldSize(viewport.zoom, viewport.tileSize);
  const top = Math.min(size, Math.max(0, box.minY));
  const bottom = Math.min(size, Math.max(0, box.maxY));
  const north = worldToPosition(worldPoint(0, top), viewport.zoom, viewport.tileSize).lat;
  const south = worldToPosition(worldPoint(0, bottom), viewport.zoom, viewport.tileSize).lat;
  if (box.maxX - box.minX >= size) return bounds(-180, south, 180, north);
  const west = worldToPosition(
    worldPoint(wrapWorldX(box.minX, viewport.zoom, viewport.tileSize), top),
    viewport.zoom,
    viewport.tileSize,
  ).lon;
  const east = worldToPosition(
    worldPoint(wrapWorldX(box.maxX, viewport.zoom, viewport.tileSize), top),
    viewport.zoom,
    viewport.tileSize,
  ).lon;
  return bounds(west, south, east, north);
}

/**
 * The integer zoom whose tiles are closest in size to the viewport's pixels.
 *
 * Rounding rather than flooring: at zoom 7.6 the tiles of level 8 are nearer
 * the right scale than level 7's, and drawing level 7 there means every tile is
 * stretched by a factor of one and a half.
 */
export function visibleTileZoom(viewport: Viewport): number {
  return Math.max(0, Math.round(viewport.zoom));
}

interface TileRange {
  readonly xFrom: number;
  readonly xTo: number;
  readonly yFrom: number;
  readonly yTo: number;
}

/** The raw tile index range the display covers, x unwrapped and y clamped to the grid. */
function rangeFor(viewport: Viewport, z: number): TileRange {
  assertZoom(z);
  const box = visibleWorldBox(viewport);
  const factor = worldSize(z, viewport.tileSize) / worldSize(viewport.zoom, viewport.tileSize);
  const grid = 2 ** z;
  const first = (value: number): number => Math.floor((value * factor) / viewport.tileSize);
  const last = (value: number): number => Math.ceil((value * factor) / viewport.tileSize) - 1;
  const xFrom = first(box.minX);
  const xTo = Math.max(xFrom, last(box.maxX));
  const yFrom = Math.min(grid - 1, Math.max(0, first(box.minY)));
  const yTo = Math.min(grid - 1, Math.max(yFrom, last(box.maxY)));
  return { xFrom, xTo, yFrom, yTo };
}

/**
 * How many tiles `visibleTiles` would return, without building the list.
 *
 * Same reason the coverage helpers have one: a caller that wants to refuse a
 * frame has to be able to refuse it before paying for it.
 */
export function visibleTileCount(viewport: Viewport, z = visibleTileZoom(viewport)): number {
  const range = rangeFor(viewport, z);
  return (range.xTo - range.xFrom + 1) * (range.yTo - range.yFrom + 1);
}

/**
 * Every tile the display needs, in row-major order from the north-west.
 *
 * A tile can appear more than once when the display shows several copies of the
 * world; the entries differ in `worldCopy`, which is how a renderer knows to
 * draw the same image in two places rather than treating the second as a
 * duplicate to be dropped.
 */
export function visibleTiles(
  viewport: Viewport,
  z = visibleTileZoom(viewport),
): readonly VisibleTile[] {
  const range = rangeFor(viewport, z);
  const count = (range.xTo - range.xFrom + 1) * (range.yTo - range.yFrom + 1);
  require_(count <= MAX_VISIBLE_TILES, 'MALFORMED_INPUT', 'this frame asks for too many tiles', {
    count,
    limit: MAX_VISIBLE_TILES,
    zoom: z,
  });
  const grid = 2 ** z;
  const out: VisibleTile[] = [];
  for (let y = range.yFrom; y <= range.yTo; y += 1) {
    for (let x = range.xFrom; x <= range.xTo; x += 1) {
      const worldCopy = Math.floor(x / grid);
      out.push({ tile: tile(x - worldCopy * grid, y, z), worldCopy });
    }
  }
  return out;
}

/** The distinct tiles the display needs, ignoring which world copy each is in. */
export function visibleTileSet(viewport: Viewport, z = visibleTileZoom(viewport)): readonly Tile[] {
  const seen = new Set<string>();
  const out: Tile[] = [];
  for (const entry of visibleTiles(viewport, z)) {
    const key = `${entry.tile.z}/${entry.tile.x}/${entry.tile.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry.tile);
  }
  return out;
}
