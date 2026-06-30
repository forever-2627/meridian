import { require_ } from '../core/errors.js';
import { toRadians } from '../core/units.js';
import {
  crossesAntimeridian,
  latLng,
  boundsOf,
  type Bounds,
  type LatLng,
} from '../geodesy/types.js';
import { clampToWebMercator } from '../projection/webMercator.js';
import { screenPoint, Viewport } from './camera.js';
import { positionToWorld, worldPoint, worldSize, worldToPosition, wrapWorldX } from './world.js';

/** Space to leave around the fitted box, in screen pixels, per edge. */
export interface Padding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface FitOptions {
  /** A number applies to every edge. Default 0. */
  readonly padding?: number | Partial<Padding>;
  /** A ceiling below the viewport's own, for fitting a box so small it would fill the screen. */
  readonly maxZoom?: number;
}

/** The same padding on every edge. */
export function padding(all: number): Padding {
  return { top: all, right: all, bottom: all, left: all };
}

function resolvePadding(value: number | Partial<Padding> | undefined): Padding {
  if (value === undefined) return padding(0);
  if (typeof value === 'number') return padding(value);
  return {
    top: value.top ?? 0,
    right: value.right ?? 0,
    bottom: value.bottom ?? 0,
    left: value.left ?? 0,
  };
}

/** The extent of a box in world pixels, and where its middle is. */
interface BoxExtent {
  readonly spanX: number;
  readonly spanY: number;
  readonly centre: LatLng;
}

/**
 * A geographic box measured in world pixels at `zoom`.
 *
 * A box crossing the antimeridian has its east edge carried into the next copy
 * of the world before the width is taken. Subtracting the folded values instead
 * gives the complement — everything the box is not — which reads as a fit that
 * zooms all the way out for no visible reason.
 */
function extentOf(box: Bounds, zoom: number, tileSize: number): BoxExtent {
  const size = worldSize(zoom, tileSize);
  const west = positionToWorld(latLng(box.west, 0), zoom, tileSize).x;
  const rawEast = positionToWorld(latLng(box.east, 0), zoom, tileSize).x;
  const east = crossesAntimeridian(box) ? rawEast + size : rawEast;
  const north = positionToWorld(latLng(0, clampToWebMercator(box.north)), zoom, tileSize).y;
  const south = positionToWorld(latLng(0, clampToWebMercator(box.south)), zoom, tileSize).y;
  const spanX = Math.max(0, east - west);
  const spanY = Math.max(0, south - north);
  return {
    spanX,
    spanY,
    centre: worldToPosition(
      worldPoint(wrapWorldX(west + spanX / 2, zoom, tileSize), north + spanY / 2),
      zoom,
      tileSize,
    ),
  };
}

/**
 * The bounding box of a rectangle turned by `bearing`, as a width and a height.
 *
 * Rotating the four corners and taking their extremes gives the same two
 * numbers; this is that arithmetic with the symmetry already used up.
 */
function rotatedExtent(
  spanX: number,
  spanY: number,
  bearing: number,
): { readonly width: number; readonly height: number } {
  const b = toRadians(bearing);
  const cos = Math.abs(Math.cos(b));
  const sin = Math.abs(Math.sin(b));
  return { width: spanX * cos + spanY * sin, height: spanX * sin + spanY * cos };
}

/** How much room a viewport has left once its padding is taken out. */
function available(viewport: Viewport, pad: Padding): { width: number; height: number } {
  const width = viewport.width - pad.left - pad.right;
  const height = viewport.height - pad.top - pad.bottom;
  require_(
    Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0,
    'INVALID_BOUNDS',
    'the padding leaves no room to fit anything in',
    { width, height },
  );
  return { width, height };
}

/**
 * The largest zoom at which `box` fits inside `viewport`, padding allowed for.
 *
 * The box is measured under the viewport's own bearing, so a turned map fits a
 * box by zooming out further than a north-up one would. Fitting north-up and
 * then turning is the cheap version and it leaves the corners off the display.
 */
export function zoomForBounds(viewport: Viewport, box: Bounds, options: FitOptions = {}): number {
  const pad = resolvePadding(options.padding);
  const room = available(viewport, pad);
  const ceiling = Math.min(viewport.maxZoom, options.maxZoom ?? viewport.maxZoom);
  require_(
    ceiling >= viewport.minZoom,
    'INVALID_ZOOM',
    'the zoom ceiling lies below the viewport minimum',
    { ceiling, minZoom: viewport.minZoom },
  );
  const extent = extentOf(box, viewport.zoom, viewport.tileSize);
  const turned = rotatedExtent(extent.spanX, extent.spanY, viewport.bearing);
  // A box with no extent in either direction fits at every zoom, so the answer
  // is the ceiling rather than an infinity that would clamp to it by luck.
  const byWidth = turned.width > 0 ? room.width / turned.width : Infinity;
  const byHeight = turned.height > 0 ? room.height / turned.height : Infinity;
  const scale = Math.min(byWidth, byHeight);
  if (!Number.isFinite(scale)) return ceiling;
  return Math.min(ceiling, Math.max(viewport.minZoom, viewport.zoom + Math.log2(scale)));
}

/**
 * A viewport showing `box`, as close in as it will go.
 *
 * Asymmetric padding moves the centre as well as the zoom: the box is centred in
 * what is left of the display, not in the display.
 */
export function fitBounds(viewport: Viewport, box: Bounds, options: FitOptions = {}): Viewport {
  const pad = resolvePadding(options.padding);
  const room = available(viewport, pad);
  const zoom = zoomForBounds(viewport, box, options);
  const centre = extentOf(box, viewport.zoom, viewport.tileSize).centre;
  const target = screenPoint(pad.left + room.width / 2, pad.top + room.height / 2);
  return viewport.with({ zoom, centre }).shiftSoThat(centre, target);
}

/** A viewport showing every one of `points`. */
export function fitPoints(
  viewport: Viewport,
  points: readonly LatLng[],
  options: FitOptions = {},
): Viewport {
  return fitBounds(viewport, boundsOf(points), options);
}
