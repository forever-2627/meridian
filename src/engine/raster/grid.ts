import { require_ } from '../core/errors.js';
import { EARTH_MEAN_RADIUS_M } from '../core/constants.js';
import { bounds, latLng, type Bounds, type LatLng } from '../geodesy/types.js';

/** A height in metres, or absent. Absent is not zero. */
export type Height = number | null;

/**
 * A rectangle of height samples over a geographic extent.
 *
 * Samples are row-major from the north-west corner, which is the order every
 * raster format in this area writes. Reading one bottom-up because the plane's
 * y axis points north is the commonest way to end up with a relief lit from the
 * wrong side, and it looks entirely plausible until compared with a map.
 */
export interface Grid {
  readonly extent: Bounds;
  readonly width: number;
  readonly height: number;
  readonly heights: readonly Height[];
}

/**
 * Build a grid, checking that its shape and its samples agree.
 *
 * Two samples in each direction is the minimum: one gives no spacing to divide
 * by, and every gradient below needs a neighbour to difference against.
 */
export function grid(
  extent: Bounds,
  width: number,
  height: number,
  heights: readonly Height[],
): Grid {
  require_(
    Number.isInteger(width) && width >= 2,
    'MALFORMED_INPUT',
    'a grid needs at least two samples across',
    { width },
  );
  require_(
    Number.isInteger(height) && height >= 2,
    'MALFORMED_INPUT',
    'a grid needs at least two samples down',
    { height },
  );
  require_(
    heights.length === width * height,
    'MALFORMED_INPUT',
    'the sample count must match the width times the height',
    { width, height, count: heights.length },
  );
  require_(
    extent.east > extent.west && extent.north > extent.south,
    'INVALID_BOUNDS',
    'a grid needs an extent with room in it',
    { extent },
  );
  for (const value of heights) {
    require_(
      value === null || (typeof value === 'number' && Number.isFinite(value)),
      'MALFORMED_INPUT',
      'a height is a finite number or null',
      { value },
    );
  }
  return Object.freeze({ extent, width, height, heights: Object.freeze([...heights]) });
}

/** The height at a sample, or null when it is absent or outside the grid. */
export function heightAt(g: Grid, column: number, row: number): Height {
  if (column < 0 || row < 0 || column >= g.width || row >= g.height) return null;
  return g.heights[row * g.width + column] ?? null;
}

/** Whether a sample is inside the grid at all. */
export function insideGrid(g: Grid, column: number, row: number): boolean {
  return column >= 0 && row >= 0 && column < g.width && row < g.height;
}

/**
 * The spacing between samples, in degrees.
 *
 * The extent runs from the centre of the first sample to the centre of the
 * last, so a row of `w` samples spans `w − 1` intervals. Dividing by `w` scales
 * every slope taken from the grid by `w / (w − 1)`.
 */
export function degreeSpacingOf(g: Grid): { readonly x: number; readonly y: number } {
  return {
    x: (g.extent.east - g.extent.west) / (g.width - 1),
    y: (g.extent.north - g.extent.south) / (g.height - 1),
  };
}

/**
 * The ground distance between samples, in metres.
 *
 * Separately for the two axes, because a degree of longitude is shorter than a
 * degree of latitude everywhere but the equator, and taking one figure for both
 * tilts every slope towards north-south at high latitude.
 */
export function resolutionOf(g: Grid): { readonly x: number; readonly y: number } {
  const spacing = degreeSpacingOf(g);
  const middle = ((g.extent.north + g.extent.south) / 2) * (Math.PI / 180);
  const metresPerDegree = (Math.PI / 180) * EARTH_MEAN_RADIUS_M;
  return {
    x: spacing.x * metresPerDegree * Math.cos(middle),
    y: spacing.y * metresPerDegree,
  };
}

/** The position of a sample. */
export function positionOf(g: Grid, column: number, row: number): LatLng {
  const spacing = degreeSpacingOf(g);
  return latLng(g.extent.west + column * spacing.x, g.extent.north - row * spacing.y);
}

/** Where a position falls in sample coordinates, fractional and possibly outside. */
export function sampleCoordinates(
  g: Grid,
  point: LatLng,
): { readonly column: number; readonly row: number } {
  const spacing = degreeSpacingOf(g);
  return {
    column: (point.lon - g.extent.west) / spacing.x,
    row: (g.extent.north - point.lat) / spacing.y,
  };
}

/**
 * The height at a position, by bilinear interpolation of the four samples round
 * it.
 *
 * Absent if any of the four is. Interpolating across a hole would fill it with
 * a plausible-looking surface built from nothing, and a hole that reads as
 * terrain is worse than one that reads as a hole.
 */
export function sampleAt(g: Grid, point: LatLng): Height {
  const { column, row } = sampleCoordinates(g, point);
  if (column < 0 || row < 0 || column > g.width - 1 || row > g.height - 1) return null;
  const west = Math.floor(column);
  const north = Math.floor(row);
  const east = Math.min(west + 1, g.width - 1);
  const south = Math.min(north + 1, g.height - 1);
  const fx = column - west;
  const fy = row - north;

  const nw = heightAt(g, west, north);
  const ne = heightAt(g, east, north);
  const sw = heightAt(g, west, south);
  const se = heightAt(g, east, south);
  if (nw === null || ne === null || sw === null || se === null) return null;

  const top = nw + (ne - nw) * fx;
  const bottom = sw + (se - sw) * fx;
  return top + (bottom - top) * fy;
}

/** The lowest and highest heights present, or null when every sample is absent. */
export function heightRangeOf(g: Grid): readonly [number, number] | null {
  let lowest = Infinity;
  let highest = -Infinity;
  for (const value of g.heights) {
    if (value === null) continue;
    if (value < lowest) lowest = value;
    if (value > highest) highest = value;
  }
  return lowest === Infinity ? null : [lowest, highest];
}

/** How many samples carry a height. */
export function presentCount(g: Grid): number {
  return g.heights.reduce<number>((total, value) => (value === null ? total : total + 1), 0);
}

/**
 * The same grid with every height multiplied.
 *
 * Vertical exaggeration is applied before any gradient is taken, not after, so
 * the slope it produces is the slope of the exaggerated surface rather than a
 * scaled copy of the true one. On a hillshade the two differ visibly.
 */
export function exaggerate(g: Grid, factor: number): Grid {
  require_(Number.isFinite(factor), 'MALFORMED_INPUT', 'an exaggeration must be finite', {
    factor,
  });
  return grid(
    g.extent,
    g.width,
    g.height,
    g.heights.map((value) => (value === null ? null : value * factor)),
  );
}

/** A grid of one constant height, useful as a control. */
export function flatGrid(extent: Bounds, width: number, height: number, level = 0): Grid {
  return grid(extent, width, height, new Array<Height>(width * height).fill(level));
}

/** A grid built by calling a function for each sample. */
export function gridFrom(
  extent: Bounds,
  width: number,
  height: number,
  sample: (column: number, row: number) => Height,
): Grid {
  const heights: Height[] = [];
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) heights.push(sample(column, row));
  }
  return grid(extent, width, height, heights);
}

/** The extent a grid covers, as bounds. */
export function extentOf(g: Grid): Bounds {
  return bounds(g.extent.west, g.extent.south, g.extent.east, g.extent.north);
}
