import { require_ } from '../core/errors.js';
import type { LatLng } from '../geodesy/types.js';
import { boundsOf, type Bounds } from '../geodesy/types.js';
import {
  positionToWorld,
  shortestWorldDeltaX,
  worldSize,
  worldToPosition,
  wrapWorldX,
} from '../viewport/world.js';
import { settlePoints, totalWeight, type SettledPoint, type WeightedPoint } from './points.js';

/** A crowd of points standing in for itself, at one zoom. */
export interface Cluster<T = unknown> {
  /** The weighted mean of the members, taken in world pixels and unprojected. */
  readonly position: LatLng;
  /** How many points are in it. One is a perfectly good answer. */
  readonly count: number;
  /** The sum of the members' weights, which is not the count unless all are one. */
  readonly weight: number;
  /** The members, in the order they were given in. */
  readonly members: readonly SettledPoint<T>[];
  /** The smallest box containing every member. */
  readonly extent: Bounds;
}

/** How a clustering is set up. */
export interface ClusterOptions {
  /** The zoom the marks will be drawn at. */
  readonly zoom: number;
  /** How much screen a mark takes, in pixels at that zoom. */
  readonly cellSizePx: number;
}

function checkOptions(options: ClusterOptions): void {
  require_(Number.isFinite(options.zoom), 'INVALID_ZOOM', 'a clustering zoom must be finite', {
    zoom: options.zoom,
  });
  require_(
    Number.isFinite(options.cellSizePx) && options.cellSizePx > 0,
    'MALFORMED_INPUT',
    'a cell size must be a positive number of pixels',
    { cellSizePx: options.cellSizePx },
  );
  // The world has to hold at least one cell, or every point falls in cell zero
  // and the clustering says nothing.
  require_(
    worldSize(options.zoom) >= options.cellSizePx,
    'MALFORMED_INPUT',
    'a cell wider than the world clusters everything into one mark',
    { zoom: options.zoom, cellSizePx: options.cellSizePx },
  );
}

/**
 * Which cell a point falls in.
 *
 * The world coordinate divided by the cell size and rounded down, with x folded
 * first so the world wraps: a point at longitude 179 and one at -179 are two
 * cells apart at low zoom, not a world apart. A point exactly on a boundary
 * belongs to the cell east and south of it, which is the half-open convention
 * used everywhere else here and is worth stating because the other choice is
 * equally reasonable and gives different clusters.
 */
export function cellOf(
  position: LatLng,
  options: ClusterOptions,
): { readonly column: number; readonly row: number } {
  checkOptions(options);
  const world = positionToWorld(position, options.zoom);
  const columns = Math.ceil(worldSize(options.zoom) / options.cellSizePx);
  const column = Math.floor(wrapWorldX(world.x, options.zoom) / options.cellSizePx) % columns;
  return { column, row: Math.floor(world.y / options.cellSizePx) };
}

/** The key a cell is filed under. Column first, so a row reads left to right. */
function cellKey(column: number, row: number): string {
  return `${row}:${column}`;
}

/**
 * The weighted mean of a set of points, taken in world pixels.
 *
 * Averaging longitude directly puts the mean of two points either side of the
 * antimeridian in the middle of the wrong ocean. Everything is brought to world
 * pixels relative to the first member, which is what makes the wrap come out
 * right, and the mean is unprojected at the end.
 */
export function meanPosition<T>(points: readonly SettledPoint<T>[], zoom: number): LatLng {
  require_(points.length > 0, 'EMPTY_GEOMETRY', 'there is no mean of no points', {});
  const anchor = positionToWorld((points[0] as SettledPoint<T>).position, zoom);
  let sumWeight = 0;
  let sumX = 0;
  let sumY = 0;
  for (const point of points) {
    const world = positionToWorld(point.position, zoom);
    // Zero-weight points still pull the mean nowhere but must not divide by
    // nothing, so a set that is entirely weightless falls back to counting.
    const weight = point.weight;
    sumWeight += weight;
    sumX += shortestWorldDeltaX(anchor.x, world.x, zoom) * weight;
    sumY += (world.y - anchor.y) * weight;
  }
  if (sumWeight === 0) {
    const evenly = points.length;
    let plainX = 0;
    let plainY = 0;
    for (const point of points) {
      const world = positionToWorld(point.position, zoom);
      plainX += shortestWorldDeltaX(anchor.x, world.x, zoom);
      plainY += world.y - anchor.y;
    }
    return worldToPosition(
      { x: wrapWorldX(anchor.x + plainX / evenly, zoom), y: anchor.y + plainY / evenly },
      zoom,
    );
  }
  return worldToPosition(
    { x: wrapWorldX(anchor.x + sumX / sumWeight, zoom), y: anchor.y + sumY / sumWeight },
    zoom,
  );
}

/**
 * Cluster points by the cell they fall in at one zoom.
 *
 * Cells come back in reading order from the north-west, and the members inside
 * each come back in the order they were given. Two runs over the same points at
 * the same zoom are the same run, which is what lets a caller diff two frames
 * rather than redraw them.
 */
export function clusterPoints<T>(
  points: readonly WeightedPoint<T>[],
  options: ClusterOptions,
): Cluster<T>[] {
  checkOptions(options);
  const settled = settlePoints(points);
  const cells = new Map<string, SettledPoint<T>[]>();
  const order: Array<{ key: string; column: number; row: number }> = [];
  for (const point of settled) {
    const { column, row } = cellOf(point.position, options);
    const key = cellKey(column, row);
    const held = cells.get(key);
    if (held === undefined) {
      cells.set(key, [point]);
      order.push({ key, column, row });
    } else {
      held.push(point);
    }
  }
  order.sort((a, b) => (a.row === b.row ? a.column - b.column : a.row - b.row));
  return order.map(({ key }) => {
    const members = cells.get(key) as SettledPoint<T>[];
    return {
      position: meanPosition(members, options.zoom),
      count: members.length,
      weight: totalWeight(members),
      members,
      extent: boundsOf(members.map((member) => member.position)),
    };
  });
}

/**
 * How far apart two clusters are on screen, in pixels at a zoom.
 *
 * What a caller needs to decide whether two marks would collide, and not the
 * same ordering as the distance in metres: near the poles a pixel covers far
 * less ground than at the equator, so two clusters far apart in metres can be
 * touching on screen.
 */
export function clusterSeparation(a: LatLng, b: LatLng, zoom: number): number {
  const one = positionToWorld(a, zoom);
  const other = positionToWorld(b, zoom);
  return Math.hypot(shortestWorldDeltaX(one.x, other.x, zoom), other.y - one.y);
}

/** The heaviest cluster, or the first of several that tie. */
export function largestCluster<T>(clusters: readonly Cluster<T>[]): Cluster<T> | null {
  let best: Cluster<T> | null = null;
  for (const cluster of clusters) {
    if (best === null || cluster.weight > best.weight) best = cluster;
  }
  return best;
}

/** Every cluster holding more than one point. */
export function crowdedClusters<T>(clusters: readonly Cluster<T>[]): Cluster<T>[] {
  return clusters.filter((cluster) => cluster.count > 1);
}
