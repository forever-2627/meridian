import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { bounds, latLng } from '../geodesy/types.js';
import {
  degreeSpacingOf,
  exaggerate,
  extentOf,
  flatGrid,
  grid,
  gridFrom,
  heightAt,
  heightRangeOf,
  insideGrid,
  positionOf,
  presentCount,
  resolutionOf,
  sampleAt,
  sampleCoordinates,
  type Height,
} from './grid.js';

const EXTENT = bounds(0, 0, 10, 10);

/** A three-by-three grid, written the way it looks on a map: north row first. */
const RAMP = grid(EXTENT, 3, 3, [0, 10, 20, 0, 10, 20, 0, 10, 20]);

describe('grid', () => {
  it('holds its samples row-major from the north-west', () => {
    // The corner the format writes from, and the one a bottom-up read inverts.
    const value = grid(EXTENT, 2, 2, [1, 2, 3, 4]);
    expect(heightAt(value, 0, 0)).toBe(1);
    expect(heightAt(value, 1, 0)).toBe(2);
    expect(heightAt(value, 0, 1)).toBe(3);
    expect(heightAt(value, 1, 1)).toBe(4);
  });

  it('puts the first sample at the north-west corner', () => {
    const north = positionOf(RAMP, 0, 0);
    expect(north.lon).toBeCloseTo(0, 9);
    expect(north.lat).toBeCloseTo(10, 9);
    const south = positionOf(RAMP, 2, 2);
    expect(south.lon).toBeCloseTo(10, 9);
    expect(south.lat).toBeCloseTo(0, 9);
  });

  it('refuses a sample count that does not match the shape', () => {
    try {
      grid(EXTENT, 3, 3, [1, 2, 3]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a grid too small to have a spacing', () => {
    for (const [w, h] of [
      [1, 3],
      [3, 1],
      [0, 0],
    ]) {
      try {
        grid(EXTENT, w as number, h as number, []);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('refuses an extent with no extent', () => {
    for (const bad of [bounds(0, 0, 0, 10), bounds(0, 5, 10, 5)]) {
      try {
        grid(bad, 2, 2, [0, 0, 0, 0]);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'INVALID_BOUNDS')).toBe(true);
      }
    }
  });

  it('refuses a height that is neither a finite number nor absent', () => {
    for (const bad of [Number.NaN, Infinity, 'high' as unknown as Height]) {
      try {
        grid(EXTENT, 2, 2, [0, 0, 0, bad]);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('takes an absent height', () => {
    const value = grid(EXTENT, 2, 2, [0, null, 0, 0]);
    expect(heightAt(value, 1, 0)).toBeNull();
    expect(presentCount(value)).toBe(3);
  });

  it('reports a sample outside the grid as absent rather than throwing', () => {
    for (const [c, r] of [
      [-1, 0],
      [0, -1],
      [3, 0],
      [0, 3],
    ]) {
      expect(heightAt(RAMP, c as number, r as number)).toBeNull();
      expect(insideGrid(RAMP, c as number, r as number)).toBe(false);
    }
  });

  it('cannot be edited', () => {
    expect(Object.isFrozen(RAMP)).toBe(true);
    expect(Object.isFrozen(RAMP.heights)).toBe(true);
  });
});

describe('spacing', () => {
  it('divides by one fewer than the sample count', () => {
    // A sample is a point, not a cell. Dividing by the count instead scales
    // every slope by w over w-1, which is badly wrong on a small grid.
    const spacing = degreeSpacingOf(RAMP);
    expect(spacing.x).toBeCloseTo(5, 9);
    expect(spacing.y).toBeCloseTo(5, 9);
  });

  it('agrees with the positions it puts the samples at', () => {
    const spacing = degreeSpacingOf(RAMP);
    const first = positionOf(RAMP, 0, 0);
    const second = positionOf(RAMP, 1, 0);
    expect(second.lon - first.lon).toBeCloseTo(spacing.x, 9);
  });

  it('gives a shorter east-west metre spacing away from the equator', () => {
    // A degree of longitude is shorter than a degree of latitude everywhere
    // but the equator, and one figure for both tilts every slope north-south.
    // Equal degree spans on both axes, so any difference in metres is the
    // convergence of the meridians and nothing else.
    const equator = resolutionOf(grid(bounds(0, -1, 2, 1), 3, 3, new Array(9).fill(0)));
    const north = resolutionOf(grid(bounds(0, 59, 2, 61), 3, 3, new Array(9).fill(0)));
    expect(equator.x / equator.y).toBeCloseTo(1, 3);
    expect(north.x / north.y).toBeCloseTo(Math.cos((60 * Math.PI) / 180), 3);
  });

  it('turns a position into fractional sample coordinates', () => {
    const middle = sampleCoordinates(RAMP, latLng(5, 5));
    expect(middle.column).toBeCloseTo(1, 9);
    expect(middle.row).toBeCloseTo(1, 9);
    const quarter = sampleCoordinates(RAMP, latLng(2.5, 7.5));
    expect(quarter.column).toBeCloseTo(0.5, 9);
    expect(quarter.row).toBeCloseTo(0.5, 9);
  });
});

describe('sampleAt', () => {
  it('gives a sample exactly at a sample position', () => {
    expect(sampleAt(RAMP, latLng(0, 10))).toBeCloseTo(0, 9);
    expect(sampleAt(RAMP, latLng(10, 10))).toBeCloseTo(20, 9);
  });

  it('interpolates between samples', () => {
    expect(sampleAt(RAMP, latLng(2.5, 10))).toBeCloseTo(5, 9);
    expect(sampleAt(RAMP, latLng(7.5, 0))).toBeCloseTo(15, 9);
  });

  it('interpolates in both directions at once', () => {
    const tilted = grid(EXTENT, 2, 2, [0, 10, 10, 20]);
    expect(sampleAt(tilted, latLng(5, 5))).toBeCloseTo(10, 9);
    expect(sampleAt(tilted, latLng(0, 5))).toBeCloseTo(5, 9);
    expect(sampleAt(tilted, latLng(5, 10))).toBeCloseTo(5, 9);
  });

  it('is absent outside the grid', () => {
    expect(sampleAt(RAMP, latLng(-1, 5))).toBeNull();
    expect(sampleAt(RAMP, latLng(5, 11))).toBeNull();
  });

  it('is absent near a hole rather than filling it in', () => {
    // A hole that reads as terrain is worse than one that reads as a hole.
    const holed = grid(EXTENT, 3, 3, [0, 0, null, 0, 0, 0, 0, 0, 0]);
    expect(sampleAt(holed, latLng(7.5, 7.5))).toBeNull();
    expect(sampleAt(holed, latLng(10, 10))).toBeNull();
  });

  it('does not spread a hole past the samples that bound the point', () => {
    const holed = grid(EXTENT, 3, 3, [0, 0, null, 0, 0, 0, 0, 0, 0]);
    expect(sampleAt(holed, latLng(2.5, 2.5))).toBe(0);
    expect(sampleAt(holed, latLng(0, 0))).toBe(0);
  });

  it('agrees with a linear read along a straight ramp', () => {
    for (const lon of [0, 1.25, 3.75, 6, 9.5, 10]) {
      expect(sampleAt(RAMP, latLng(lon, 5))).toBeCloseTo(lon * 2, 9);
    }
  });
});

describe('heightRangeOf', () => {
  it('finds the lowest and highest present', () => {
    expect(heightRangeOf(RAMP)).toEqual([0, 20]);
  });

  it('ignores absent samples', () => {
    expect(heightRangeOf(grid(EXTENT, 2, 2, [null, 5, null, -5]))).toEqual([-5, 5]);
  });

  it('is null when every sample is absent', () => {
    expect(heightRangeOf(grid(EXTENT, 2, 2, [null, null, null, null]))).toBeNull();
  });

  it('does not read an absent sample as sea level', () => {
    // Sea level is a real height and a hole in the data is not.
    expect(heightRangeOf(grid(EXTENT, 2, 2, [null, 100, null, 200]))).toEqual([100, 200]);
  });
});

describe('exaggerate', () => {
  it('multiplies every present height', () => {
    expect(heightRangeOf(exaggerate(RAMP, 3))).toEqual([0, 60]);
  });

  it('leaves absent samples absent', () => {
    const holed = exaggerate(grid(EXTENT, 2, 2, [null, 5, 0, 0]), 2);
    expect(heightAt(holed, 0, 0)).toBeNull();
    expect(heightAt(holed, 1, 0)).toBe(10);
  });

  it('refuses a factor that is not finite', () => {
    try {
      exaggerate(RAMP, Number.NaN);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('builders', () => {
  it('makes a flat grid at a level', () => {
    const flat = flatGrid(EXTENT, 4, 4, 7);
    expect(heightRangeOf(flat)).toEqual([7, 7]);
    expect(presentCount(flat)).toBe(16);
  });

  it('calls the sample function once per sample, in row-major order', () => {
    const seen: string[] = [];
    gridFrom(EXTENT, 3, 2, (column, row) => {
      seen.push(`${column},${row}`);
      return 0;
    });
    expect(seen).toEqual(['0,0', '1,0', '2,0', '0,1', '1,1', '2,1']);
  });

  it('builds a grid matching what heightAt then reads back', () => {
    const built = gridFrom(EXTENT, 4, 3, (column, row) => column * 100 + row);
    for (let row = 0; row < 3; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        expect(heightAt(built, column, row)).toBe(column * 100 + row);
      }
    }
  });

  it('reports the extent it was built over', () => {
    expect(extentOf(RAMP)).toEqual(EXTENT);
  });
});
