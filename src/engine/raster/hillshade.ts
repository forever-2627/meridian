import { require_ } from '../core/errors.js';
import { heightAt, resolutionOf, type Grid, type Height } from './grid.js';

/** A rate of change of height with distance, in each direction. */
export interface Gradient {
  readonly dzdx: number;
  readonly dzdy: number;
}

export const DEFAULT_AZIMUTH = 315;
export const DEFAULT_ALTITUDE = 45;

function degrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

function radians(value: number): number {
  return (value * Math.PI) / 180;
}

/**
 * A sample's neighbourhood, with a missing side mirrored from the present one.
 *
 * An edge sample has no full neighbourhood, and mirroring leaves its gradient
 * biased low rather than absent — a border of holes round every raster is worse
 * than a border of gentle slopes. A genuinely absent sample inside the grid is
 * not mirrored: that is a hole in the data and it propagates.
 */
function neighbourhood(g: Grid, column: number, row: number): readonly Height[] | null {
  const at = (dx: number, dy: number): Height => {
    const c = Math.min(Math.max(column + dx, 0), g.width - 1);
    const r = Math.min(Math.max(row + dy, 0), g.height - 1);
    return heightAt(g, c, r);
  };
  const cells = [
    at(-1, -1),
    at(0, -1),
    at(1, -1),
    at(-1, 0),
    at(0, 0),
    at(1, 0),
    at(-1, 1),
    at(0, 1),
    at(1, 1),
  ];
  return cells.some((value) => value === null) ? null : cells;
}

/**
 * The gradient at a sample, by the third-order finite difference over its eight
 * neighbours.
 *
 * The centre sample takes no part in its own gradient, which is what makes the
 * estimate insensitive to a single bad reading — the case a simple central
 * difference handles worst, since there the bad sample is half the answer.
 */
export function gradientAt(g: Grid, column: number, row: number): Gradient | null {
  const cells = neighbourhood(g, column, row);
  if (cells === null) return null;
  const [a, b, c, d, , f, gg, h, i] = cells as number[];
  const spacing = resolutionOf(g);
  return {
    dzdx:
      ((c as number) +
        2 * (f as number) +
        (i as number) -
        ((a as number) + 2 * (d as number) + (gg as number))) /
      (8 * spacing.x),
    // Row index grows southward, so this difference is south minus north: it
    // is negative where the ground rises towards the north.
    dzdy:
      ((gg as number) +
        2 * (h as number) +
        (i as number) -
        ((a as number) + 2 * (b as number) + (c as number))) /
      (8 * spacing.y),
  };
}

/** The steepness at a sample, in radians from horizontal. */
export function slopeAt(g: Grid, column: number, row: number): number | null {
  const gradient = gradientAt(g, column, row);
  if (gradient === null) return null;
  return Math.atan(Math.hypot(gradient.dzdx, gradient.dzdy));
}

/**
 * The compass direction the surface faces, degrees clockwise from north.
 *
 * Null on a flat sample. A flat surface faces nowhere, and reporting north for
 * it draws a false lineation across every plain in the dataset — the sort of
 * artefact that gets read as a fault line.
 */
export function aspectAt(g: Grid, column: number, row: number): number | null {
  const gradient = gradientAt(g, column, row);
  if (gradient === null) return null;
  if (gradient.dzdx === 0 && gradient.dzdy === 0) return null;
  // atan2 gives a mathematical angle, measured anticlockwise from east. A
  // bearing is measured clockwise from north, and 90 minus the one is the
  // other; folding the raw angle into 0-360 instead leaves it a quarter turn
  // out and mirrored, which reads as a plausible aspect map facing the wrong
  // way.
  const value = 90 - degrees(Math.atan2(gradient.dzdy, -gradient.dzdx));
  return ((value % 360) + 360) % 360;
}

export interface LightSource {
  /** Degrees clockwise from north the light comes from. */
  readonly azimuth: number;
  /** Degrees above the horizon. */
  readonly altitude: number;
}

/**
 * The conventional light, from the north-west.
 *
 * Not arbitrary. A relief lit from the south-east reads as inverted to most
 * people, hills becoming hollows, and the illusion is strong enough that it
 * survives being told about it.
 */
export const DEFAULT_LIGHT: LightSource = Object.freeze({
  azimuth: DEFAULT_AZIMUTH,
  altitude: DEFAULT_ALTITUDE,
});

export function light(azimuth: number, altitude: number): LightSource {
  require_(
    Number.isFinite(azimuth) && azimuth >= 0 && azimuth <= 360,
    'MALFORMED_INPUT',
    'an azimuth is between 0 and 360 degrees',
    { azimuth },
  );
  require_(
    Number.isFinite(altitude) && altitude >= 0 && altitude <= 90,
    'MALFORMED_INPUT',
    'an altitude is between 0 and 90 degrees',
    { altitude },
  );
  return Object.freeze({ azimuth, altitude });
}

/**
 * Brightness at a sample, from 0 to 1.
 *
 * Negative brightness is clamped to zero rather than kept: a surface facing
 * away from the light is unlit, and there is no such thing as being lit less
 * than not at all.
 */
export function hillshadeAt(
  g: Grid,
  column: number,
  row: number,
  source: LightSource = DEFAULT_LIGHT,
): number | null {
  const slope = slopeAt(g, column, row);
  if (slope === null) return null;
  const aspect = aspectAt(g, column, row);
  const zenith = radians(90 - source.altitude);
  if (aspect === null) return Math.max(0, Math.cos(zenith));
  const value =
    Math.cos(zenith) * Math.cos(slope) +
    Math.sin(zenith) * Math.sin(slope) * Math.cos(radians(source.azimuth - aspect));
  return Math.max(0, Math.min(1, value));
}

/** Brightness at every sample, row-major, absent where the gradient is. */
export function hillshade(
  g: Grid,
  source: LightSource = DEFAULT_LIGHT,
): readonly (number | null)[] {
  const values: (number | null)[] = [];
  for (let row = 0; row < g.height; row += 1) {
    for (let column = 0; column < g.width; column += 1) {
      values.push(hillshadeAt(g, column, row, source));
    }
  }
  return Object.freeze(values);
}

/** Steepness at every sample, in radians. */
export function slopeGrid(g: Grid): readonly (number | null)[] {
  const values: (number | null)[] = [];
  for (let row = 0; row < g.height; row += 1) {
    for (let column = 0; column < g.width; column += 1) values.push(slopeAt(g, column, row));
  }
  return Object.freeze(values);
}

/** Aspect at every sample, in degrees, null where the ground is flat. */
export function aspectGrid(g: Grid): readonly (number | null)[] {
  const values: (number | null)[] = [];
  for (let row = 0; row < g.height; row += 1) {
    for (let column = 0; column < g.width; column += 1) values.push(aspectAt(g, column, row));
  }
  return Object.freeze(values);
}

/** Steepness at a sample expressed as a percentage rise over run. */
export function slopePercentAt(g: Grid, column: number, row: number): number | null {
  const slope = slopeAt(g, column, row);
  return slope === null ? null : Math.tan(slope) * 100;
}
