import { DEFAULT_TILE_SIZE_PX } from '../core/constants.js';
import { require_ } from '../core/errors.js';
import { normalizeBearing, toRadians } from '../core/units.js';
import { latLng, type LatLng } from '../geodesy/types.js';
import { clampToWebMercator } from '../projection/webMercator.js';
import {
  positionToWorld,
  shortestWorldDeltaX,
  worldPoint,
  worldResolution,
  worldSize,
  worldToPosition,
  wrapWorldX,
  type WorldPoint,
} from './world.js';

/** A point in screen pixels: origin at the top-left of the display, y downward. */
export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

/** Build a screen point. */
export function screenPoint(x: number, y: number): ScreenPoint {
  return { x, y };
}

export const DEFAULT_MIN_ZOOM = 0;
export const DEFAULT_MAX_ZOOM = 24;

export interface ViewportOptions {
  readonly centre: LatLng;
  readonly zoom: number;
  readonly width: number;
  readonly height: number;
  /** The compass direction drawn at the top of the screen. Default 0, north up. */
  readonly bearing?: number;
  readonly tileSize?: number;
  readonly minZoom?: number;
  readonly maxZoom?: number;
}

function clampZoom(zoom: number, minZoom: number, maxZoom: number): number {
  return Math.min(maxZoom, Math.max(minZoom, zoom));
}

/**
 * What is on screen, and where.
 *
 * The transform is a similarity — rotation, uniform scale, translation — so a
 * straight line on the ground is a straight line on screen and a circle stays a
 * circle. There is no pitch. That is a limit of the model rather than a missing
 * feature: pitch turns every one of these into a projective divide, and the
 * label placement and hit testing built on this class assume the affine case.
 *
 * Every move returns a new viewport. A gesture that turns out to be cancelled is
 * dropped rather than undone, and a half-applied camera cannot exist.
 */
export class Viewport {
  readonly centre: LatLng;
  readonly zoom: number;
  readonly bearing: number;
  readonly width: number;
  readonly height: number;
  readonly tileSize: number;
  readonly minZoom: number;
  readonly maxZoom: number;

  constructor(options: ViewportOptions) {
    const minZoom = options.minZoom ?? DEFAULT_MIN_ZOOM;
    const maxZoom = options.maxZoom ?? DEFAULT_MAX_ZOOM;
    const tileSize = options.tileSize ?? DEFAULT_TILE_SIZE_PX;
    require_(
      Number.isFinite(minZoom) && Number.isFinite(maxZoom) && minZoom <= maxZoom,
      'INVALID_ZOOM',
      'the zoom range must be finite and not inverted',
      { minZoom, maxZoom },
    );
    require_(Number.isFinite(options.zoom), 'INVALID_ZOOM', 'zoom must be finite', {
      zoom: options.zoom,
    });
    // A container that has not been laid out yet reports zero. Returning
    // nonsense for it is worse than refusing: every derived value would be a
    // division by zero dressed up as a coordinate.
    require_(
      Number.isFinite(options.width) &&
        Number.isFinite(options.height) &&
        options.width > 0 &&
        options.height > 0,
      'INVALID_BOUNDS',
      'a viewport must have a positive finite size in pixels',
      { width: options.width, height: options.height },
    );
    require_(
      Number.isFinite(tileSize) && tileSize > 0,
      'MALFORMED_INPUT',
      'tile size must be a positive number of pixels',
      { tileSize },
    );
    require_(
      Number.isFinite(options.centre.lon) && Number.isFinite(options.centre.lat),
      'MALFORMED_INPUT',
      'the centre must have finite coordinates',
      { lon: options.centre.lon, lat: options.centre.lat },
    );
    const bearing = options.bearing ?? 0;
    require_(Number.isFinite(bearing), 'MALFORMED_INPUT', 'bearing must be finite', { bearing });

    this.minZoom = minZoom;
    this.maxZoom = maxZoom;
    this.tileSize = tileSize;
    this.zoom = clampZoom(options.zoom, minZoom, maxZoom);
    this.width = options.width;
    this.height = options.height;
    this.bearing = normalizeBearing(bearing);
    this.centre = latLng(options.centre.lon, clampToWebMercator(options.centre.lat));
  }

  /** The width of the whole world in pixels at this zoom. */
  get worldSize(): number {
    return worldSize(this.zoom, this.tileSize);
  }

  /** Metres per pixel at the equator. Divide by `cos(latitude)` for anywhere else. */
  get resolution(): number {
    return worldResolution(this.zoom, this.tileSize);
  }

  /** The middle of the display, which is where the centre is drawn. */
  get screenCentre(): ScreenPoint {
    return { x: this.width / 2, y: this.height / 2 };
  }

  /** The centre in world pixels at this zoom. */
  get centreWorld(): WorldPoint {
    return positionToWorld(this.centre, this.zoom, this.tileSize);
  }

  /** A copy with some fields replaced. Everything unnamed is carried over. */
  with(changes: Partial<ViewportOptions>): Viewport {
    return new Viewport({
      centre: changes.centre ?? this.centre,
      zoom: changes.zoom ?? this.zoom,
      width: changes.width ?? this.width,
      height: changes.height ?? this.height,
      bearing: changes.bearing ?? this.bearing,
      tileSize: changes.tileSize ?? this.tileSize,
      minZoom: changes.minZoom ?? this.minZoom,
      maxZoom: changes.maxZoom ?? this.maxZoom,
    });
  }

  /**
   * Where a position lands on screen.
   *
   * The world offset takes the short way round, so a position just west of the
   * antimeridian projects just east of a centre just east of it, rather than a
   * world's width away.
   */
  project(point: LatLng): ScreenPoint {
    return this.worldToScreen(positionToWorld(point, this.zoom, this.tileSize));
  }

  /** What is under a screen pixel. */
  unproject(point: ScreenPoint): LatLng {
    const world = this.screenToWorld(point);
    const size = worldSize(this.zoom, this.tileSize);
    return worldToPosition(
      worldPoint(
        wrapWorldX(world.x, this.zoom, this.tileSize),
        Math.min(size, Math.max(0, world.y)),
      ),
      this.zoom,
      this.tileSize,
    );
  }

  /**
   * Where a screen point falls in world pixels at this zoom.
   *
   * The x is **not** wrapped and the y is not clamped: a display wider than the
   * world at low zoom genuinely sees past both edges, and the tile picker needs
   * to know which world copy each part of it is in. `unproject` folds; this does
   * not.
   */
  screenToWorld(point: ScreenPoint): WorldPoint {
    require_(
      Number.isFinite(point.x) && Number.isFinite(point.y),
      'MALFORMED_INPUT',
      'screen coordinates must be finite',
      { x: point.x, y: point.y },
    );
    const offset = this.rotateIntoWorld(point.x - this.width / 2, point.y - this.height / 2);
    const centre = this.centreWorld;
    return worldPoint(centre.x + offset.x, centre.y + offset.y);
  }

  /** Where a world point at this zoom is drawn, taking the short way round in x. */
  worldToScreen(point: WorldPoint): ScreenPoint {
    require_(
      Number.isFinite(point.x) && Number.isFinite(point.y),
      'MALFORMED_INPUT',
      'world coordinates must be finite',
      { x: point.x, y: point.y },
    );
    const centre = this.centreWorld;
    return this.rotateIntoScreen(
      shortestWorldDeltaX(centre.x, point.x, this.zoom, this.tileSize),
      point.y - centre.y,
    );
  }

  /** A world-pixel offset from the centre, turned into a screen point. */
  private rotateIntoScreen(ox: number, oy: number): ScreenPoint {
    const b = toRadians(this.bearing);
    const cos = Math.cos(b);
    const sin = Math.sin(b);
    return {
      x: this.width / 2 + ox * cos + oy * sin,
      y: this.height / 2 - ox * sin + oy * cos,
    };
  }

  /** A screen offset from the middle of the display, turned into world pixels. */
  private rotateIntoWorld(sx: number, sy: number): WorldPoint {
    const b = toRadians(this.bearing);
    const cos = Math.cos(b);
    const sin = Math.sin(b);
    return { x: sx * cos - sy * sin, y: sx * sin + sy * cos };
  }

  /**
   * Move the camera by a screen delta, so the map slides the other way.
   *
   * The delta is in screen pixels and is rotated into the world before it is
   * applied, so a drag to the right is a drag to the right of the display
   * whatever the bearing — which is what a finger on the glass means.
   */
  panBy(dx: number, dy: number): Viewport {
    require_(
      Number.isFinite(dx) && Number.isFinite(dy),
      'MALFORMED_INPUT',
      'a pan must be a finite number of pixels',
      { dx, dy },
    );
    const offset = this.rotateIntoWorld(dx, dy);
    const centre = this.centreWorld;
    const size = worldSize(this.zoom, this.tileSize);
    const moved = worldPoint(
      wrapWorldX(centre.x + offset.x, this.zoom, this.tileSize),
      Math.min(size, Math.max(0, centre.y + offset.y)),
    );
    return this.with({ centre: worldToPosition(moved, this.zoom, this.tileSize) });
  }

  /** Put a position in the middle of the display. */
  panTo(centre: LatLng): Viewport {
    return this.with({ centre });
  }

  /** Change the zoom about the middle of the display. */
  zoomTo(zoom: number): Viewport {
    return this.with({ zoom });
  }

  /**
   * Change the zoom while keeping the ground under `anchor` under `anchor`.
   *
   * The correction is applied at the **new** zoom. Applying it at the old one is
   * the usual mistake: it is invisible for a scroll wheel's small steps and
   * unmistakable for a pinch.
   */
  zoomAround(anchor: ScreenPoint, zoom: number): Viewport {
    const held = this.unproject(anchor);
    const candidate = this.with({ zoom });
    if (candidate.zoom === this.zoom) return candidate;
    return candidate.shiftSoThat(held, anchor);
  }

  /** Turn the map about the middle of the display. */
  rotateTo(bearing: number): Viewport {
    return this.with({ bearing });
  }

  /** Turn the map while keeping the ground under `anchor` under `anchor`. */
  rotateAround(anchor: ScreenPoint, bearing: number): Viewport {
    const held = this.unproject(anchor);
    return this.with({ bearing }).shiftSoThat(held, anchor);
  }

  /**
   * Move the centre so `point` lands on `target`.
   *
   * The screen delta is measured on this viewport, so its rotation and its zoom
   * are the ones the correction is expressed in. That is what makes it the right
   * final step of a zoom or a turn about an anchor.
   */
  shiftSoThat(point: LatLng, target: ScreenPoint): Viewport {
    const now = this.project(point);
    return this.panBy(now.x - target.x, now.y - target.y);
  }

  /** Whether a position is drawn inside the display, edges included. */
  containsPosition(point: LatLng): boolean {
    const screen = this.project(point);
    return screen.x >= 0 && screen.x <= this.width && screen.y >= 0 && screen.y <= this.height;
  }

  /** The four corners of the display, clockwise from the top left. */
  corners(): readonly ScreenPoint[] {
    return [
      { x: 0, y: 0 },
      { x: this.width, y: 0 },
      { x: this.width, y: this.height },
      { x: 0, y: this.height },
    ];
  }
}

/** Two viewports that would draw the same frame. */
export function sameViewport(a: Viewport, b: Viewport, epsilon = 1e-9): boolean {
  return (
    Math.abs(a.zoom - b.zoom) <= epsilon &&
    Math.abs(a.bearing - b.bearing) <= epsilon &&
    Math.abs(a.width - b.width) <= epsilon &&
    Math.abs(a.height - b.height) <= epsilon &&
    a.tileSize === b.tileSize &&
    Math.abs(a.centre.lat - b.centre.lat) <= epsilon &&
    Math.abs(a.centre.lon - b.centre.lon) <= epsilon
  );
}
