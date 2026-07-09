import { describe, expect, it } from 'vitest';
import fixture from '../../../testdata/geodesy/geodesic.json' with { type: 'json' };
import { geodesicDistance, inverse } from './vincenty.js';
import { latLng } from './types.js';

describe('geodesic distance against the shipped fixture', () => {
  it('names the ellipsoid it was derived on', () => {
    expect(fixture.ellipsoid).toBe('WGS84');
    expect(fixture.meridians.length).toBeGreaterThan(3);
  });

  it.each(fixture.meridians)(
    'matches the meridian arc from $fromLat to $toLat',
    ({ fromLat, toLat, lon, metres }) => {
      // A geodesic along a meridian is the meridian itself, so the fixture's
      // numerically integrated arc and the engine's series expansion are two
      // routes to one number. A millimetre over hundreds of kilometres.
      const measured = geodesicDistance(latLng(lon, fromLat), latLng(lon, toLat));
      expect(measured).toBeCloseTo(metres, 3);
    },
  );

  it.each(fixture.meridians)(
    'runs due north from $fromLat to $toLat',
    ({ fromLat, toLat, lon }) => {
      const solution = inverse(latLng(lon, fromLat), latLng(lon, toLat));
      expect(solution.initialBearing).toBeCloseTo(0, 9);
      expect(solution.finalBearing).toBeCloseTo(0, 9);
    },
  );

  it.each(fixture.equators)(
    'matches the equator arc from $fromLon to $toLon',
    ({ fromLon, toLon, metres }) => {
      const measured = geodesicDistance(latLng(fromLon, 0), latLng(toLon, 0));
      expect(measured).toBeCloseTo(metres, 3);
    },
  );

  it('measures the equator on the semi-major axis and not the mean radius', () => {
    // The check that would catch a sphere standing in for the ellipsoid: the
    // earth is flattened, so a quarter of the equator runs about seventeen
    // kilometres longer than a quarter of a meridian, and on a sphere the two
    // would come out equal.
    const quarterEquator = geodesicDistance(latLng(0, 0), latLng(90, 0));
    const quarterMeridian = geodesicDistance(latLng(0, 0), latLng(0, 90));
    expect(quarterEquator - quarterMeridian).toBeGreaterThan(16000);
    expect(quarterEquator - quarterMeridian).toBeLessThan(18000);
  });
});
