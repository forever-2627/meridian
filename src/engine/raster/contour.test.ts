import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { bounds, latLng } from '../geodesy/types.js';
import { grid, sampleAt, type Height } from './grid.js';
import {
  betweenSamples,
  cellAverage,
  cellCount,
  cellHeights,
  checkLevels,
  contourLevels,
  crossingFraction,
  CELL_CORNERS,
} from './contour.js';

const EXTENT = bounds(0, 0, 4, 4);

function make(width: number, height: number, heights: readonly Height[]) {
  return grid(EXTENT, width, height, heights);
}

/** A 3x3 grid rising north-eastward, so no two corners of a cell agree. */
const SLOPE = make(3, 3, [30, 40, 50, 20, 30, 40, 10, 20, 30]);

describe('cellHeights', () => {
  it('reads the four corners anticlockwise from the south-west', () => {
    const cell = cellHeights(SLOPE, 0, 0);
    expect(cell).toEqual([20, 30, 40, 30]);
    expect(CELL_CORNERS).toEqual(['southWest', 'southEast', 'northEast', 'northWest']);
  });

  it('walks with the column and the row', () => {
    // A plane reads the same in every cell, so the walk is checked against a
    // surface whose cells differ from one another.
    const bumpy = make(3, 3, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(cellHeights(bumpy, 0, 0)).toEqual([4, 5, 2, 1]);
    expect(cellHeights(bumpy, 1, 0)).toEqual([5, 6, 3, 2]);
    expect(cellHeights(bumpy, 1, 1)).toEqual([8, 9, 6, 5]);
  });

  it('has no reading for a cell missing a corner', () => {
    const holed = make(3, 3, [30, 40, 50, 20, null, 40, 10, 20, 30]);
    expect(cellHeights(holed, 0, 0)).toBeNull();
    expect(cellHeights(holed, 1, 1)).toBeNull();
  });

  it('has no reading for a cell off the edge of the grid', () => {
    expect(cellHeights(SLOPE, 2, 0)).toBeNull();
    expect(cellHeights(SLOPE, 0, 2)).toBeNull();
  });
});

describe('cellAverage', () => {
  it('averages all four corners', () => {
    expect(cellAverage([10, 20, 30, 40])).toBe(25);
  });

  it('is not any one corner', () => {
    // The saddle rule turns on this value, and a cell's corners are the only
    // heights it has: there is no sample in the middle to read instead.
    const cell = cellHeights(SLOPE, 0, 0);
    expect(cell).not.toBeNull();
    const average = cellAverage(cell as [number, number, number, number]);
    expect(average).toBe(30);
    expect(average).not.toBe(cell?.[0]);
  });

  it('agrees with the surface at the middle of a cell', () => {
    // Bilinear sampling at the centre of a cell is the mean of its corners, so
    // a saddle settled by the average is settled by the surface the rest of
    // the package reads, not by a second one.
    const middle = latLng(1, 3);
    expect(sampleAt(SLOPE, middle)).toBeCloseTo(30, 10);
  });
});

describe('cellCount', () => {
  it('is one fewer than the samples in each direction', () => {
    expect(cellCount(SLOPE)).toBe(4);
    expect(cellCount(make(2, 2, [1, 2, 3, 4]))).toBe(1);
  });
});

describe('checkLevels', () => {
  it('accepts an increasing list', () => {
    expect(() => checkLevels([10, 20, 30])).not.toThrow();
  });

  it('refuses an empty list', () => {
    expect(() => checkLevels([])).toThrowError(/required/);
  });

  it('refuses a repeated level', () => {
    expect(() => checkLevels([10, 10])).toThrowError(/increase/);
  });

  it('refuses a decreasing level', () => {
    expect(() => checkLevels([10, 30, 20])).toThrowError(/increase/);
  });

  it('refuses a level that is not finite', () => {
    try {
      checkLevels([10, Number.NaN]);
      throw new Error('expected a failure');
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('contourLevels', () => {
  it('puts levels at multiples of the interval', () => {
    expect(contourLevels(SLOPE, 10)).toEqual([20, 30, 40]);
  });

  it('does not depend on where the range starts', () => {
    // Two grids over the same ground contoured at the same interval have to
    // produce lines at the same heights, or they cannot be drawn together.
    const shifted = make(3, 3, [33, 43, 53, 23, 33, 43, 13, 23, 33]);
    expect(contourLevels(shifted, 10)).toEqual([20, 30, 40, 50]);
    for (const level of contourLevels(shifted, 10)) expect(level % 10).toBe(0);
  });

  it('leaves out a level sitting exactly on the lowest or highest sample', () => {
    const levels = contourLevels(SLOPE, 10);
    expect(levels).not.toContain(10);
    expect(levels).not.toContain(50);
  });

  it('produces levels the check accepts', () => {
    expect(() => checkLevels(contourLevels(SLOPE, 5))).not.toThrow();
  });

  it('has nothing to contour on flat ground', () => {
    expect(contourLevels(make(2, 2, [7, 7, 7, 7]), 10)).toEqual([]);
  });

  it('has nothing to contour where every sample is absent', () => {
    expect(contourLevels(make(2, 2, [null, null, null, null]), 10)).toEqual([]);
  });

  it('refuses an interval that is not positive', () => {
    expect(() => contourLevels(SLOPE, 0)).toThrowError(/positive/);
    expect(() => contourLevels(SLOPE, -5)).toThrowError(/positive/);
  });
});

describe('crossingFraction', () => {
  it('is the way along from the near height to the far one', () => {
    expect(crossingFraction(10, 20, 15)).toBeCloseTo(0.5, 12);
    expect(crossingFraction(10, 20, 12)).toBeCloseTo(0.2, 12);
  });

  it('runs the other way when the edge descends', () => {
    expect(crossingFraction(20, 10, 12)).toBeCloseTo(0.8, 12);
  });

  it('is nought at the near end and one at the far end', () => {
    expect(crossingFraction(10, 20, 10)).toBe(0);
    expect(crossingFraction(10, 20, 20)).toBe(1);
  });

  it('refuses an edge at one height', () => {
    expect(() => crossingFraction(10, 10, 10)).toThrowError(/one height/);
  });

  it('refuses a level the edge does not reach', () => {
    expect(() => crossingFraction(10, 20, 25)).toThrowError(/between/);
    expect(() => crossingFraction(10, 20, 5)).toThrowError(/between/);
  });
});

describe('betweenSamples', () => {
  it('lands on the near sample at nought and the far one at one', () => {
    expect(betweenSamples(SLOPE, [0, 0], [1, 0], 0)).toEqual(latLng(0, 4));
    expect(betweenSamples(SLOPE, [0, 0], [1, 0], 1)).toEqual(latLng(2, 4));
  });

  it('interpolates along the edge', () => {
    const point = betweenSamples(SLOPE, [0, 0], [0, 1], 0.25);
    expect(point.lon).toBeCloseTo(0, 12);
    expect(point.lat).toBeCloseTo(3.5, 12);
  });

  it('puts the crossing where the surface actually reaches the level', () => {
    // The interpolation of a crossing and the bilinear reading of the surface
    // are the same straight line along a grid edge, so the point a crossing
    // reports is the point that samples at the level asked for.
    const fraction = crossingFraction(20, 30, 24);
    const point = betweenSamples(SLOPE, [0, 1], [1, 1], fraction);
    expect(sampleAt(SLOPE, point)).toBeCloseTo(24, 10);
  });
});
