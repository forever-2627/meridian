import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { bounds } from '../geodesy/types.js';
import { exaggerate, flatGrid, grid, gridFrom, resolutionOf, type Grid } from './grid.js';
import {
  DEFAULT_ALTITUDE,
  DEFAULT_AZIMUTH,
  DEFAULT_LIGHT,
  aspectAt,
  aspectGrid,
  gradientAt,
  hillshade,
  hillshadeAt,
  light,
  slopeAt,
  slopeGrid,
  slopePercentAt,
} from './hillshade.js';

const EXTENT = bounds(0, 0, 1, 1);

/** A plane rising to the east: height depends only on the column. */
function eastward(rise: number, size = 5): Grid {
  return gridFrom(EXTENT, size, size, (column) => column * rise);
}

/** A plane rising to the north: height falls as the row index grows. */
function northward(rise: number, size = 5): Grid {
  return gridFrom(EXTENT, size, size, (_column, row) => (size - 1 - row) * rise);
}

describe('gradientAt', () => {
  it('is zero everywhere on flat ground', () => {
    const flat = flatGrid(EXTENT, 5, 5, 100);
    for (let row = 0; row < 5; row += 1) {
      for (let column = 0; column < 5; column += 1) {
        const gradient = gradientAt(flat, column, row);
        expect(gradient?.dzdx).toBeCloseTo(0, 12);
        expect(gradient?.dzdy).toBeCloseTo(0, 12);
      }
    }
  });

  it('agrees with the rise over the run on a straight plane', () => {
    // Checked against the spacing the grid reports, not against a number
    // copied out of the implementation.
    const rise = 10;
    const g = eastward(rise);
    const spacing = resolutionOf(g);
    const gradient = gradientAt(g, 2, 2);
    expect(gradient?.dzdx).toBeCloseTo(rise / spacing.x, 9);
    expect(gradient?.dzdy).toBeCloseTo(0, 9);
  });

  it('is south minus north, so it is negative where the ground rises northward', () => {
    const gradient = gradientAt(northward(10), 2, 2);
    expect(gradient?.dzdy).toBeLessThan(0);
    expect(gradient?.dzdx).toBeCloseTo(0, 9);
    expect(gradientAt(northward(-10), 2, 2)?.dzdy).toBeGreaterThan(0);
  });

  it('ignores the centre sample', () => {
    // Which is what makes the estimate insensitive to one bad reading, the
    // case a central difference handles worst.
    const clean = eastward(10);
    const spiked = grid(
      EXTENT,
      5,
      5,
      clean.heights.map((h, i) => (i === 12 ? 9999 : h)),
    );
    expect(gradientAt(spiked, 2, 2)).toEqual(gradientAt(clean, 2, 2));
  });

  it('is absent where a neighbour is', () => {
    const holed = grid(
      EXTENT,
      5,
      5,
      eastward(10).heights.map((h, i) => (i === 6 ? null : h)),
    );
    expect(gradientAt(holed, 2, 2)).toBeNull();
    expect(gradientAt(holed, 4, 4)).not.toBeNull();
  });

  it('mirrors the missing side at an edge rather than giving up', () => {
    // A border of holes round every raster is worse than a border of gentle
    // slopes, and the mirrored estimate is biased low rather than absent.
    const g = eastward(10);
    expect(gradientAt(g, 0, 0)).not.toBeNull();
    expect(Math.abs(gradientAt(g, 0, 2)?.dzdx as number)).toBeLessThan(
      Math.abs(gradientAt(g, 2, 2)?.dzdx as number) + 1e-9,
    );
  });
});

describe('slopeAt', () => {
  it('is zero on flat ground', () => {
    expect(slopeAt(flatGrid(EXTENT, 5, 5, 3), 2, 2)).toBeCloseTo(0, 12);
  });

  it('is the arctangent of the gradient', () => {
    const g = eastward(10);
    const gradient = gradientAt(g, 2, 2);
    expect(slopeAt(g, 2, 2)).toBeCloseTo(
      Math.atan(Math.hypot(gradient?.dzdx as number, gradient?.dzdy as number)),
      12,
    );
  });

  it('rises with the ground', () => {
    const gentle = slopeAt(eastward(1), 2, 2) as number;
    const steep = slopeAt(eastward(100), 2, 2) as number;
    expect(steep).toBeGreaterThan(gentle);
    expect(steep).toBeLessThan(Math.PI / 2);
  });

  it('rises with vertical exaggeration', () => {
    // Applied before the difference, so it is the slope of the exaggerated
    // surface rather than a scaled copy of the true one.
    const g = eastward(10);
    expect(slopeAt(exaggerate(g, 3), 2, 2) as number).toBeGreaterThan(slopeAt(g, 2, 2) as number);
  });

  it('is the same whichever way the ground tilts', () => {
    expect(slopeAt(eastward(10), 2, 2)).toBeCloseTo(slopeAt(eastward(-10), 2, 2) as number, 12);
  });

  it('reports a percentage rise over run', () => {
    const g = eastward(10);
    expect(slopePercentAt(g, 2, 2)).toBeCloseTo(Math.tan(slopeAt(g, 2, 2) as number) * 100, 9);
  });

  it('fills a whole grid', () => {
    expect(slopeGrid(eastward(10))).toHaveLength(25);
  });
});

describe('aspectAt', () => {
  it('faces west where the ground rises to the east', () => {
    // Aspect is the direction the surface looks towards, which is downhill.
    expect(aspectAt(eastward(10), 2, 2)).toBeCloseTo(270, 6);
  });

  it('faces east where the ground rises to the west', () => {
    expect(aspectAt(eastward(-10), 2, 2)).toBeCloseTo(90, 6);
  });

  it('faces south where the ground rises to the north', () => {
    expect(aspectAt(northward(10), 2, 2)).toBeCloseTo(180, 6);
  });

  it('faces north where the ground rises to the south', () => {
    expect(aspectAt(northward(-10), 2, 2)).toBeCloseTo(0, 6);
  });

  it('is null on flat ground rather than defaulting to north', () => {
    // Reporting north for a flat sample draws a false lineation across every
    // plain in the dataset, and it gets read as a fault line.
    expect(aspectAt(flatGrid(EXTENT, 5, 5, 42), 2, 2)).toBeNull();
    expect(aspectGrid(flatGrid(EXTENT, 3, 3)).every((value) => value === null)).toBe(true);
  });

  it('stays within a full turn', () => {
    for (const g of [eastward(7), northward(-3), eastward(-2)]) {
      for (let row = 0; row < 5; row += 1) {
        for (let column = 0; column < 5; column += 1) {
          const value = aspectAt(g, column, row);
          if (value === null) continue;
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThan(360);
        }
      }
    }
  });

  it('turns with the ground it is measuring', () => {
    // A surface tilted towards the south-east faces somewhere between south
    // and east, whatever the arithmetic does in between.
    const tilted = gridFrom(EXTENT, 5, 5, (column, row) => -column * 10 + (4 - row) * 10);
    const value = aspectAt(tilted, 2, 2) as number;
    expect(value).toBeGreaterThan(90);
    expect(value).toBeLessThan(180);
  });
});

describe('hillshadeAt', () => {
  it('lights flat ground by the altitude alone', () => {
    const flat = flatGrid(EXTENT, 5, 5, 10);
    expect(hillshadeAt(flat, 2, 2)).toBeCloseTo(Math.cos((45 * Math.PI) / 180), 9);
    expect(hillshadeAt(flat, 2, 2, light(0, 90))).toBeCloseTo(1, 9);
  });

  it('lights a slope facing the light more than one facing away', () => {
    const facingWest = eastward(30);
    const facingEast = eastward(-30);
    const fromWest = light(270, 45);
    expect(hillshadeAt(facingWest, 2, 2, fromWest) as number).toBeGreaterThan(
      hillshadeAt(facingEast, 2, 2, fromWest) as number,
    );
  });

  it('defaults to the conventional north-west light', () => {
    expect(DEFAULT_LIGHT.azimuth).toBe(DEFAULT_AZIMUTH);
    expect(DEFAULT_LIGHT.altitude).toBe(DEFAULT_ALTITUDE);
    expect(DEFAULT_AZIMUTH).toBe(315);
    const g = eastward(30);
    expect(hillshadeAt(g, 2, 2)).toBe(hillshadeAt(g, 2, 2, light(315, 45)));
  });

  it('clamps a surface facing away to unlit rather than negatively lit', () => {
    const steep = eastward(100000);
    const value = hillshadeAt(steep, 2, 2, light(90, 5)) as number;
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(0.2);
  });

  it('stays between nought and one everywhere', () => {
    for (const g of [eastward(50), northward(-20), flatGrid(EXTENT, 5, 5, 1)]) {
      for (const value of hillshade(g, light(120, 30))) {
        if (value === null) continue;
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it('agrees with the published formula', () => {
    const g = eastward(20);
    const source = light(200, 35);
    const slope = slopeAt(g, 2, 2) as number;
    const aspect = aspectAt(g, 2, 2) as number;
    const zenith = ((90 - source.altitude) * Math.PI) / 180;
    const expected =
      Math.cos(zenith) * Math.cos(slope) +
      Math.sin(zenith) * Math.sin(slope) * Math.cos(((source.azimuth - aspect) * Math.PI) / 180);
    expect(hillshadeAt(g, 2, 2, source)).toBeCloseTo(Math.max(0, expected), 12);
  });

  it('is absent where the gradient is', () => {
    const holed = grid(
      EXTENT,
      5,
      5,
      eastward(10).heights.map((h, i) => (i === 6 ? null : h)),
    );
    expect(hillshadeAt(holed, 2, 2)).toBeNull();
  });

  it('fills a whole grid', () => {
    expect(hillshade(eastward(10))).toHaveLength(25);
  });
});

describe('light', () => {
  it('refuses an azimuth or altitude out of range', () => {
    for (const [azimuth, altitude] of [
      [-1, 45],
      [361, 45],
      [0, -1],
      [0, 91],
      [Number.NaN, 45],
    ]) {
      try {
        light(azimuth as number, altitude as number);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('takes the ends of both ranges', () => {
    expect(() => light(0, 0)).not.toThrow();
    expect(() => light(360, 90)).not.toThrow();
  });
});
