import { GeoError, require_ } from '../core/errors.js';
import { latLng, type LatLng } from '../geodesy/types.js';
import { heightAt, heightRangeOf, positionOf, type Grid } from './grid.js';

/**
 * One extracted contour at one level.
 *
 * `closed` is not derivable from the positions by a reader: a ring is written
 * without repeating its first position, so a ring and an open line that happens
 * to end near where it started look alike. Only a ring can be filled, so the
 * distinction is carried rather than guessed.
 */
export interface ContourLine {
  readonly level: number;
  readonly positions: readonly LatLng[];
  readonly closed: boolean;
}

/** Every line extracted from one grid, grouped by the level it was cut at. */
export interface ContourSet {
  readonly levels: readonly number[];
  readonly lines: readonly ContourLine[];
}

/** Which corner of a cell is which, anticlockwise from the south-west. */
export const CELL_CORNERS = Object.freeze([
  'southWest',
  'southEast',
  'northEast',
  'northWest',
] as const);

/** A corner name, for reading a classification back. */
export type CellCorner = (typeof CELL_CORNERS)[number];

/**
 * The four heights of one cell, in `CELL_CORNERS` order.
 *
 * Every corner is present: a cell missing one is not a cell, and carrying the
 * absence into the tuple would push the same check into every classification.
 */
export type CellHeights = readonly [number, number, number, number];

/**
 * The four samples bounding the cell whose north-west corner is at
 * (`column`, `row`), or null when any of them is absent.
 *
 * A cell missing a corner has no classification at all rather than a partial
 * one: three corners give no consistent reading of where the surface crosses,
 * and substituting a neighbour for the missing one invents a crossing.
 */
export function cellHeights(g: Grid, column: number, row: number): CellHeights | null {
  const northWest = heightAt(g, column, row);
  const northEast = heightAt(g, column + 1, row);
  const southEast = heightAt(g, column + 1, row + 1);
  const southWest = heightAt(g, column, row + 1);
  if (northWest === null || northEast === null || southEast === null || southWest === null) {
    return null;
  }
  return [southWest, southEast, northEast, northWest];
}

/**
 * The average of a cell's four corners.
 *
 * This is the value the saddle rule is settled by. There is no centre sample to
 * read instead — a cell is four corners with nothing in the middle — so a rule
 * that reaches for one silently reads a neighbouring corner and settles two
 * adjacent saddles against each other.
 */
export function cellAverage(heights: CellHeights): number {
  return (heights[0] + heights[1] + heights[2] + heights[3]) / 4;
}

/** How many cells a grid has, which is one fewer than its samples each way. */
export function cellCount(g: Grid): number {
  return (g.width - 1) * (g.height - 1);
}

/**
 * Check a list of contour levels.
 *
 * Strictly increasing, because two levels at the same height would extract the
 * same line twice and a decreasing list is almost always a list built in the
 * wrong order rather than one meant that way.
 */
export function checkLevels(levels: readonly number[]): void {
  require_(levels.length > 0, 'MALFORMED_INPUT', 'contour levels are required', {});
  for (const [index, level] of levels.entries()) {
    require_(Number.isFinite(level), 'MALFORMED_INPUT', 'a contour level must be finite', {
      index,
      level,
    });
    const previous = levels[index - 1];
    require_(
      previous === undefined || level > previous,
      'MALFORMED_INPUT',
      'contour levels must increase',
      { index, level, previous },
    );
  }
}

/**
 * The levels at a given interval that fall inside a grid's height range.
 *
 * Levels sit at multiples of the interval rather than at the lowest height plus
 * one, so two grids of the same area contoured at the same interval produce
 * lines at the same heights and can be drawn over each other.
 *
 * A level exactly at the lowest or highest sample is left out. A contour there
 * is either the whole grid boundary or a single point, and neither is a line
 * anybody asked for.
 */
export function contourLevels(g: Grid, interval: number): number[] {
  require_(
    Number.isFinite(interval) && interval > 0,
    'MALFORMED_INPUT',
    'a contour interval must be finite and positive',
    { interval },
  );
  const range = heightRangeOf(g);
  if (range === null) return [];
  const [lowest, highest] = range;
  const levels: number[] = [];
  const first = Math.floor(lowest / interval) + 1;
  for (let step = first; step * interval < highest; step += 1) {
    const level = step * interval;
    if (level > lowest) levels.push(level);
  }
  return levels;
}

/**
 * Where along the edge between two samples the surface reaches a level.
 *
 * Linear between the two heights, which is the same reading of the surface that
 * bilinear sampling makes, so a contour at a level runs through the points
 * `sampleAt` reports that level at rather than near them.
 */
export function crossingFraction(near: number, far: number, level: number): number {
  require_(near !== far, 'DEGENERATE_GEOMETRY', 'an edge at one height has no crossing', {
    near,
    level,
  });
  const fraction = (level - near) / (far - near);
  require_(
    fraction >= 0 && fraction <= 1,
    'DEGENERATE_GEOMETRY',
    'the level does not fall between the two heights',
    { near, far, level },
  );
  return fraction;
}

/** The position a fraction of the way from one sample to another. */
export function betweenSamples(
  g: Grid,
  from: readonly [number, number],
  to: readonly [number, number],
  fraction: number,
): LatLng {
  const a = positionOf(g, from[0], from[1]);
  const b = positionOf(g, to[0], to[1]);
  return latLng(a.lon + (b.lon - a.lon) * fraction, a.lat + (b.lat - a.lat) * fraction);
}

/**
 * Extract contours from a grid.
 *
 * Specified in `raster.md`. Not implemented in this build. The cell walk, the
 * average that settles a saddle and the interpolation of one crossing all exist
 * above; what is missing is the sixteen-case classification, the choice each
 * saddle forces, and the stitching of the loose segments into rings and open
 * lines.
 *
 * The stitching is the part that has to be derived rather than transcribed. A
 * segment is produced per cell in whatever order the cells are walked, and the
 * run it belongs to is only known once its neighbours are in hand, so the joins
 * have to be found by the endpoints they share and not by the order they arrive
 * in. Telling a ring from an open line falls out of that: a run whose two ends
 * meet is a ring, and one whose ends are both on the boundary of the grid is
 * open. A run that ends anywhere else has not been stitched all the way.
 */
export function contourLines(g: Grid, levels: readonly number[]): ContourSet {
  void g;
  void levels;
  throw new GeoError('NOT_IMPLEMENTED', 'contours are specified but not implemented', {
    levels: levels.length,
  });
}
