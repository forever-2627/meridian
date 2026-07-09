import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { checkHierarchyOptions, hierarchyZooms } from './hierarchy.js';

const OPTIONS = { minZoom: 2, maxZoom: 8, cellSizePx: 64 };

describe('hierarchy options', () => {
  it('accepts a whole range', () => {
    expect(() => checkHierarchyOptions(OPTIONS)).not.toThrow();
  });

  it('refuses a fractional zoom', () => {
    // A viewport between two levels is an ordinary state, but a level of the
    // tree is not: there is nothing between zoom four and zoom five to build.
    try {
      checkHierarchyOptions({ ...OPTIONS, minZoom: 2.5 });
      throw new Error('expected a failure');
    } catch (error) {
      expect(isGeoError(error, 'INVALID_ZOOM')).toBe(true);
    }
  });

  it('refuses a range that runs backwards', () => {
    expect(() => checkHierarchyOptions({ ...OPTIONS, minZoom: 9 })).toThrowError(/at or above/);
  });

  it('accepts a range of one level', () => {
    expect(() => checkHierarchyOptions({ ...OPTIONS, minZoom: 5, maxZoom: 5 })).not.toThrow();
  });

  it('refuses a cell size that is not positive', () => {
    expect(() => checkHierarchyOptions({ ...OPTIONS, cellSizePx: -1 })).toThrowError(/positive/);
  });
});

describe('hierarchyZooms', () => {
  it('runs deepest first, which is the order a tree is built in', () => {
    // Each level is clustered from the level below it, so the deepest has to
    // exist before anything above it can.
    expect(hierarchyZooms(OPTIONS)).toEqual([8, 7, 6, 5, 4, 3, 2]);
  });

  it('covers both ends of the range', () => {
    const zooms = hierarchyZooms(OPTIONS);
    expect(zooms[0]).toBe(OPTIONS.maxZoom);
    expect(zooms[zooms.length - 1]).toBe(OPTIONS.minZoom);
  });

  it('is a single level when both ends agree', () => {
    expect(hierarchyZooms({ ...OPTIONS, minZoom: 4, maxZoom: 4 })).toEqual([4]);
  });
});
