import {
  DEFAULT_TILE_SIZE_PX,
  OGC_PIXEL_SIZE_M,
  WEB_MERCATOR_EXTENT_M,
} from '../core/constants.js';
import { GeoError } from '../core/errors.js';
import { toRadians } from '../core/units.js';
import type { LatLng } from '../geodesy/types.js';
import type { PlanePoint } from '../projection/types.js';
import { clampToWebMercator, webMercator } from '../projection/webMercator.js';
import { assertZoom, tile, type Tile } from './tile.js';

/** A point inside a tile, in pixels from its north-west corner. */
export interface PixelPoint {
  readonly x: number;
  readonly y: number;
}

/** A tile together with the pixel offset of a position inside it. */
export interface TileAndPixel {
  readonly tile: Tile;
  readonly pixel: PixelPoint;
}

/** Ground resolution at the equator, metres per pixel, at zoom `z`. */
export function resolution(z: number, tileSize = DEFAULT_TILE_SIZE_PX): number {
  assertZoom(z);
  if (!(tileSize > 0) || !Number.isFinite(tileSize)) {
    throw new GeoError('INVALID_RESOLUTION', 'tile size must be positive and finite', { tileSize });
  }
  return (2 * WEB_MERCATOR_EXTENT_M) / (tileSize * 2 ** z);
}

/**
 * Ground resolution at a latitude, metres per pixel.
 *
 * Web Mercator stretches the parallel by `1/cos(phi)`, so a pixel covers
 * `cos(phi)` times as much ground there as it does at the equator.
 */
export function resolutionAtLatitude(
  z: number,
  latitude: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): number {
  return resolution(z, tileSize) * Math.cos(toRadians(clampToWebMercator(latitude)));
}

/**
 * The zoom level at which a resolution is achieved. Not rounded: a caller
 * wanting an integer level rounds it, and which way depends on whether it would
 * rather over-fetch or under-fetch.
 */
export function zoomForResolution(metresPerPixel: number, tileSize = DEFAULT_TILE_SIZE_PX): number {
  if (!(metresPerPixel > 0) || !Number.isFinite(metresPerPixel)) {
    throw new GeoError('INVALID_RESOLUTION', 'resolution must be positive and finite', {
      metresPerPixel,
    });
  }
  return Math.log2((2 * WEB_MERCATOR_EXTENT_M) / (tileSize * metresPerPixel));
}

/** The OGC scale denominator at a zoom level: resolution over the standard pixel. */
export function scaleDenominator(z: number, tileSize = DEFAULT_TILE_SIZE_PX): number {
  return resolution(z, tileSize) / OGC_PIXEL_SIZE_M;
}

/** The zoom level at which a scale denominator is achieved, unrounded. */
export function zoomForScaleDenominator(
  denominator: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): number {
  if (!(denominator > 0) || !Number.isFinite(denominator)) {
    throw new GeoError('INVALID_RESOLUTION', 'scale denominator must be positive and finite', {
      denominator,
    });
  }
  return zoomForResolution(denominator * OGC_PIXEL_SIZE_M, tileSize);
}

/**
 * The tile containing a point on the projected plane, and where inside it the
 * point falls.
 *
 * This is the one place in the codebase where the plane's northward `y` becomes
 * the tile grid's southward `y`. Everything else can stay ignorant of which way
 * up it is, which is the point of confining it here.
 */
export function tileFromPlane(
  point: PlanePoint,
  z: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
): TileAndPixel {
  assertZoom(z);
  const size = 2 ** z;
  const worldPixels = size * tileSize;
  // Normalised into [0, 1], with v measured downward from the north edge.
  const u = (point.x + WEB_MERCATOR_EXTENT_M) / (2 * WEB_MERCATOR_EXTENT_M);
  const v = (WEB_MERCATOR_EXTENT_M - point.y) / (2 * WEB_MERCATOR_EXTENT_M);
  const px = u * worldPixels;
  const py = v * worldPixels;
  const tx = Math.min(size - 1, Math.max(0, Math.floor(px / tileSize)));
  const ty = Math.min(size - 1, Math.max(0, Math.floor(py / tileSize)));
  return {
    tile: tile(tx, ty, z),
    pixel: { x: px - tx * tileSize, y: py - ty * tileSize },
  };
}

/** The tile containing a position at a zoom level. */
export function tileForPosition(point: LatLng, z: number, tileSize = DEFAULT_TILE_SIZE_PX): Tile {
  const plane = webMercator.forward({
    lon: point.lon,
    lat: clampToWebMercator(point.lat),
  });
  return tileFromPlane(plane, z, tileSize).tile;
}

/** The north-west corner of a tile on the projected plane. */
export function tileNorthWestPlane(t: Tile, tileSize = DEFAULT_TILE_SIZE_PX): PlanePoint {
  void tileSize;
  const size = 2 ** t.z;
  const world = 2 * WEB_MERCATOR_EXTENT_M;
  return {
    x: -WEB_MERCATOR_EXTENT_M + (t.x / size) * world,
    y: WEB_MERCATOR_EXTENT_M - (t.y / size) * world,
  };
}

/** The extent of a tile on the projected plane, as its two opposite corners. */
export function tilePlaneExtent(t: Tile): {
  readonly northWest: PlanePoint;
  readonly southEast: PlanePoint;
} {
  const size = 2 ** t.z;
  const world = 2 * WEB_MERCATOR_EXTENT_M;
  const step = world / size;
  const west = -WEB_MERCATOR_EXTENT_M + t.x * step;
  const north = WEB_MERCATOR_EXTENT_M - t.y * step;
  return {
    northWest: { x: west, y: north },
    southEast: { x: west + step, y: north - step },
  };
}

/** The geographic bounds of a tile. */
export function tileBounds(t: Tile): {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
} {
  const { northWest, southEast } = tilePlaneExtent(t);
  const nw = webMercator.inverse(northWest);
  const se = webMercator.inverse(southEast);
  // The inverse folds longitude into [-180, 180), so the world's east edge comes
  // back as -180; the tile grid's last column really does end at +180.
  const east = t.x === 2 ** t.z - 1 ? 180 : se.lon;
  return { west: nw.lon, south: se.lat, east, north: nw.lat };
}

/** The position at the centre of a tile. */
export function tileCenter(t: Tile): LatLng {
  const { northWest, southEast } = tilePlaneExtent(t);
  return webMercator.inverse({
    x: (northWest.x + southEast.x) / 2,
    y: (northWest.y + southEast.y) / 2,
  });
}
