import { GeoError, require_ } from '../core/errors.js';
import type { Cluster } from './grid.js';
import type { WeightedPoint } from './points.js';

/** A cluster in a hierarchy, which knows where it sits between two zooms. */
export interface HierarchyCluster<T = unknown> extends Cluster<T> {
  /** The zoom this cluster was formed at. */
  readonly zoom: number;
  /**
   * The first zoom at which the members no longer fall in one cell.
   *
   * Where a click on the mark should take the map. It is a property of the tree
   * rather than of any one level: it can only be known once the level below has
   * been built, which is why it cannot be filled in by clustering a single zoom.
   */
  readonly expansionZoom: number;
  /** The clusters one zoom deeper that this one is made of. */
  readonly children: readonly HierarchyCluster<T>[];
}

/** How a hierarchy is set up. */
export interface HierarchyOptions {
  /** The shallowest zoom to build, inclusive. */
  readonly minZoom: number;
  /** The deepest zoom to build, inclusive. */
  readonly maxZoom: number;
  /** How much screen a mark takes, in pixels, at every level. */
  readonly cellSizePx: number;
}

/** One structure covering every zoom, rather than a clustering per zoom. */
export interface ClusterHierarchy<T = unknown> {
  readonly options: HierarchyOptions;
  /** The clusters at each zoom, shallowest first. */
  readonly levels: ReadonlyMap<number, readonly HierarchyCluster<T>[]>;
}

/** Check the zoom range a hierarchy is asked for. */
export function checkHierarchyOptions(options: HierarchyOptions): void {
  require_(
    Number.isInteger(options.minZoom) && Number.isInteger(options.maxZoom),
    'INVALID_ZOOM',
    'a hierarchy is built at whole zoom levels',
    { minZoom: options.minZoom, maxZoom: options.maxZoom },
  );
  require_(
    options.minZoom <= options.maxZoom,
    'INVALID_ZOOM',
    'a hierarchy needs its shallowest zoom at or above its deepest',
    { minZoom: options.minZoom, maxZoom: options.maxZoom },
  );
  require_(
    Number.isFinite(options.cellSizePx) && options.cellSizePx > 0,
    'MALFORMED_INPUT',
    'a cell size must be a positive number of pixels',
    { cellSizePx: options.cellSizePx },
  );
}

/** The zooms a hierarchy covers, deepest first, which is the order it is built in. */
export function hierarchyZooms(options: HierarchyOptions): number[] {
  checkHierarchyOptions(options);
  const zooms: number[] = [];
  for (let zoom = options.maxZoom; zoom >= options.minZoom; zoom -= 1) zooms.push(zoom);
  return zooms;
}

/**
 * Build a cluster hierarchy.
 *
 * Specified in `clustering.md`. Not implemented in this build. The single-zoom
 * grid clustering it is built out of exists, and so does the order the levels
 * have to be built in; what is missing is the building.
 *
 * The part that has to be derived rather than transcribed is that a level is
 * clustered from the level below it and not from the points. Clustering the
 * points afresh at each zoom is easy, gives plausible-looking marks, and makes
 * a mark jump sideways as the map zooms out, because two independent
 * clusterings of the same points agree about nothing. Carrying a level up means
 * carrying its weights and its members with it, so a point's weight reaches the
 * top by having passed through every level in between.
 *
 * The expansion zoom falls out of the same walk and only from that direction: it
 * is the deepest zoom at which a cluster's members are still together, plus one,
 * and nothing at a single level can see it.
 */
export function clusterHierarchy<T>(
  points: readonly WeightedPoint<T>[],
  options: HierarchyOptions,
): ClusterHierarchy<T> {
  checkHierarchyOptions(options);
  void points;
  throw new GeoError('NOT_IMPLEMENTED', 'a cluster hierarchy is specified but not implemented', {
    minZoom: options.minZoom,
    maxZoom: options.maxZoom,
  });
}
