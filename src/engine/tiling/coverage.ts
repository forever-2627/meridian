import { DEFAULT_TILE_SIZE_PX, WEB_MERCATOR_MAX_LATITUDE } from '../core/constants.js';
import { GeoError } from '../core/errors.js';
import { crossesAntimeridian, type Bounds } from '../geodesy/types.js';
import { clampToWebMercator, webMercator } from '../projection/webMercator.js';
import { assertZoom, tile, type Tile } from './tile.js';

/** A run of tile columns, inclusive at both ends. */
interface ColumnRun {
  readonly from: number;
  readonly to: number;
}

/**
 * The runs of tile columns a bounding box covers at a zoom.
 *
 * A box crossing the antimeridian covers *two* runs: one reaching the east edge
 * of the world and one starting from its west edge. Taking a minimum and a
 * maximum instead produces a single run spanning everything between them, which
 * is the whole world minus the sliver that was actually asked for — a bug that
 * reads as merely slow rather than wrong.
 */
function columnRuns(box: Bounds, z: number): readonly ColumnRun[] {
  const size = 2 ** z;
  const columnOf = (lon: number): number => {
    const u = (lon + 180) / 360;
    return Math.min(size - 1, Math.max(0, Math.floor(u * size)));
  };
  if (crossesAntimeridian(box)) {
    return [
      { from: columnOf(box.west), to: size - 1 },
      { from: 0, to: columnOf(box.east) },
    ];
  }
  return [{ from: columnOf(box.west), to: columnOf(box.east) }];
}

/** The inclusive range of tile rows a bounding box covers at a zoom. */
function rowRange(box: Bounds, z: number, tileSize: number): { from: number; to: number } {
  const size = 2 ** z;
  const rowOf = (lat: number): number => {
    const plane = webMercator.forward({ lon: 0, lat: clampToWebMercator(lat) });
    const extent = webMercator.forward({ lon: 0, lat: WEB_MERCATOR_MAX_LATITUDE }).y;
    const v = (extent - plane.y) / (2 * extent);
    return Math.min(size - 1, Math.max(0, Math.floor(v * size)));
  };
  void tileSize;
  return { from: rowOf(box.north), to: rowOf(box.south) };
}

/**
 * Every tile at zoom `z` that intersects `box`.
 *
 * Returned in row-major order from the north-west, which is the order a viewer
 * wants to paint them in.
 */
export function tilesForBounds(
  box: Bounds,
  z: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): readonly Tile[] {
  assertZoom(z);
  const rows = rowRange(box, z, tileSize);
  const runs = columnRuns(box, z);
  const tiles: Tile[] = [];
  for (let y = rows.from; y <= rows.to; y += 1) {
    for (const run of runs) {
      for (let x = run.from; x <= run.to; x += 1) {
        tiles.push(tile(x, y, z));
      }
    }
  }
  return tiles;
}

/**
 * How many tiles `tilesForBounds` would return, without building the list.
 *
 * The viewer uses this to refuse a request before making it rather than after,
 * which is the only order in which refusing helps.
 */
export function tileCountForBounds(
  box: Bounds,
  z: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): number {
  assertZoom(z);
  const rows = rowRange(box, z, tileSize);
  const runs = columnRuns(box, z);
  let columns = 0;
  for (const run of runs) columns += run.to - run.from + 1;
  return (rows.to - rows.from + 1) * columns;
}

/**
 * The deepest zoom at which `box` needs no more than `budget` tiles.
 *
 * Returns 0 when even a single level exceeds the budget, since zoom 0 is one
 * tile and cannot.
 */
export function deepestZoomWithin(
  box: Bounds,
  budget: number,
  maxZoom = 22,
  tileSize = DEFAULT_TILE_SIZE_PX,
): number {
  if (!Number.isInteger(budget) || budget < 1) {
    throw new GeoError('MALFORMED_INPUT', 'the tile budget must be a positive integer', { budget });
  }
  assertZoom(maxZoom);
  let best = 0;
  for (let z = 0; z <= maxZoom; z += 1) {
    if (tileCountForBounds(box, z, tileSize) <= budget) best = z;
    else break;
  }
  return best;
}
