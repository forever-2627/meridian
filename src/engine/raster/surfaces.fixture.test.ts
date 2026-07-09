import { describe, expect, it } from 'vitest';
import fixture from '../../../testdata/raster/surfaces.json' with { type: 'json' };
import { EARTH_MEAN_RADIUS_M } from '../core/constants.js';
import { bounds } from '../geodesy/types.js';
import { grid, resolutionOf, type Grid } from './grid.js';
import { aspectAt, slopeAt } from './hillshade.js';

const METRES_PER_DEGREE = (Math.PI / 180) * EARTH_MEAN_RADIUS_M;

/**
 * Put a surface sampled in metres onto the equator, where a degree of longitude
 * and a degree of latitude are the same length, so one degree spacing gives the
 * square cells the surface was sampled on.
 */
function gridFor(side: number, spacingMetres: number, heights: readonly number[]): Grid {
  const degrees = spacingMetres / METRES_PER_DEGREE;
  const half = ((side - 1) * degrees) / 2;
  return grid(bounds(-half, -half, half, half), side, side, heights);
}

describe('slope and aspect against analytic surfaces', () => {
  it.each(fixture.surfaces)('places $name on square cells', ({ side, spacingMetres, heights }) => {
    const g = gridFor(side, spacingMetres, heights);
    const resolution = resolutionOf(g);
    expect(resolution.x).toBeCloseTo(spacingMetres, 6);
    expect(resolution.y).toBeCloseTo(spacingMetres, 6);
  });

  it.each(fixture.surfaces)('slopes $name', ({ side, spacingMetres, heights, expected }) => {
    const g = gridFor(side, spacingMetres, heights);
    expect(expected.length).toBeGreaterThan(0);
    for (const point of expected) {
      // Horn's method differences a quadratic exactly, so a plane and a
      // paraboloid are both cases where the closed form and the grid have to
      // agree outright rather than nearly. The engine reports radians, which
      // is what the rest of the package works in.
      const measured = slopeAt(g, point.column, point.row);
      expect(measured).not.toBeNull();
      expect((measured as number) * (180 / Math.PI)).toBeCloseTo(point.slopeDegrees, 9);
    }
  });

  it.each(fixture.surfaces)(
    'faces $name the right way',
    ({ side, spacingMetres, heights, expected }) => {
      const g = gridFor(side, spacingMetres, heights);
      for (const point of expected) {
        const measured = aspectAt(g, point.column, point.row);
        if (point.aspectDegrees === null) {
          expect(measured).toBeNull();
          continue;
        }
        expect(measured).not.toBeNull();
        // The shortest way round, so a bearing just under a full turn and one
        // just over nought are read as neighbours rather than opposites.
        const gap = Math.abs((((measured as number) - point.aspectDegrees + 540) % 360) - 180);
        expect(gap).toBeLessThan(1e-7);
      }
    },
  );

  it('covers a surface facing each of more than one direction', () => {
    const faces = new Set(
      fixture.surfaces.flatMap((surface) =>
        surface.expected.map((point) => Math.round((point.aspectDegrees ?? -1) / 45)),
      ),
    );
    expect(faces.size).toBeGreaterThan(2);
  });
});
