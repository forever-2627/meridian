import { DEFAULT_TILE_SIZE_PX, WEB_MERCATOR_EXTENT_M } from '../core/constants.js';
import { require_ } from '../core/errors.js';
import { latLng, type LatLng } from '../geodesy/types.js';
import { planePoint, type PlanePoint } from '../projection/types.js';
import { clampToWebMercator, webMercator } from '../projection/webMercator.js';

/**
 * A point in world pixels at some zoom: the origin is the north-west corner of
 * the world and `y` counts southward, matching the tile grid and the screen.
 *
 * A world point means nothing without the zoom it was computed at. Nothing here
 * carries the zoom alongside the value, because a struct that did would tempt
 * callers into mixing zooms and letting the arithmetic sort it out; instead
 * every function takes the zoom explicitly and the caller has to say it twice.
 */
export interface WorldPoint {
  readonly x: number;
  readonly y: number;
}

/** Build a world point. */
export function worldPoint(x: number, y: number): WorldPoint {
  return { x, y };
}

/**
 * The width of the whole world, in pixels, at a zoom.
 *
 * Zoom is real-valued. A viewport sitting between two levels is an ordinary
 * state — that is what a scroll wheel produces — and only tile requests round
 * it to an integer.
 */
export function worldSize(zoom: number, tileSize = DEFAULT_TILE_SIZE_PX): number {
  require_(Number.isFinite(zoom), 'INVALID_ZOOM', 'zoom must be finite', { zoom });
  require_(
    Number.isFinite(tileSize) && tileSize > 0,
    'MALFORMED_INPUT',
    'tile size must be a positive number of pixels',
    { tileSize },
  );
  const size = tileSize * Math.pow(2, zoom);
  require_(
    Number.isFinite(size) && size > 0,
    'INVALID_ZOOM',
    'zoom gives a world of no finite size',
    {
      zoom,
      tileSize,
    },
  );
  return size;
}

/** How many times bigger the world is at `to` than at `from`. */
export function worldScale(from: number, to: number): number {
  return Math.pow(2, to - from);
}

/**
 * Projected metres to world pixels.
 *
 * The subtraction in `y` is the entire north-up to south-down flip, and it
 * happens here and in the tiling package and nowhere else in the codebase.
 */
export function planeToWorld(
  point: PlanePoint,
  zoom: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): WorldPoint {
  require_(
    Number.isFinite(point.x) && Number.isFinite(point.y),
    'MALFORMED_INPUT',
    'plane coordinates must be finite',
    { x: point.x, y: point.y },
  );
  const size = worldSize(zoom, tileSize);
  const span = 2 * WEB_MERCATOR_EXTENT_M;
  return {
    x: ((point.x + WEB_MERCATOR_EXTENT_M) / span) * size,
    y: ((WEB_MERCATOR_EXTENT_M - point.y) / span) * size,
  };
}

/** World pixels back to projected metres. */
export function worldToPlane(
  point: WorldPoint,
  zoom: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): PlanePoint {
  require_(
    Number.isFinite(point.x) && Number.isFinite(point.y),
    'MALFORMED_INPUT',
    'world coordinates must be finite',
    { x: point.x, y: point.y },
  );
  const size = worldSize(zoom, tileSize);
  const span = 2 * WEB_MERCATOR_EXTENT_M;
  return planePoint(
    (point.x / size) * span - WEB_MERCATOR_EXTENT_M,
    WEB_MERCATOR_EXTENT_M - (point.y / size) * span,
  );
}

/**
 * A geographic position to world pixels.
 *
 * Latitude is clamped to the Web Mercator limit rather than refused. A drag that
 * runs off the top of the world is a gesture, not a mistake, and the alternative
 * is a viewer that throws while the user's finger is still down.
 */
export function positionToWorld(
  point: LatLng,
  zoom: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): WorldPoint {
  const safe = latLng(point.lon, clampToWebMercator(point.lat));
  return planeToWorld(webMercator.forward(safe), zoom, tileSize);
}

/** World pixels back to a geographic position, with the longitude folded once. */
export function worldToPosition(
  point: WorldPoint,
  zoom: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): LatLng {
  return webMercator.inverse(worldToPlane(point, zoom, tileSize));
}

/** Fold a world x into `[0, worldSize)`. Negative inputs land inside, not outside. */
export function wrapWorldX(x: number, zoom: number, tileSize = DEFAULT_TILE_SIZE_PX): number {
  const size = worldSize(zoom, tileSize);
  const folded = x % size;
  return folded < 0 ? folded + size : folded;
}

/**
 * The signed x offset from `from` to `to` taking the shorter way round.
 *
 * The world repeats every `worldSize` pixels, so a point at longitude 179 is
 * both slightly east and almost a whole world west of one at -179. Everything
 * that draws takes the short way, which is what puts a line across the
 * antimeridian rather than back across the Pacific.
 *
 * The result lies in `[-worldSize / 2, worldSize / 2)`: exactly antipodal points
 * go west, arbitrarily but consistently.
 */
export function shortestWorldDeltaX(
  from: number,
  to: number,
  zoom: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): number {
  const size = worldSize(zoom, tileSize);
  const half = size / 2;
  return wrapWorldX(to - from + half, zoom, tileSize) - half;
}

/** The same point expressed at another zoom. */
export function worldAtZoom(
  point: WorldPoint,
  from: number,
  to: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): WorldPoint {
  worldSize(from, tileSize);
  const factor = worldSize(to, tileSize) / worldSize(from, tileSize);
  return { x: point.x * factor, y: point.y * factor };
}

/** Ground resolution at the equator, in metres per world pixel. */
export function worldResolution(zoom: number, tileSize = DEFAULT_TILE_SIZE_PX): number {
  return (2 * WEB_MERCATOR_EXTENT_M) / worldSize(zoom, tileSize);
}
