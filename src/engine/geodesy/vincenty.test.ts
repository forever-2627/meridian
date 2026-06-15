import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { bearingDelta } from '../core/units.js';
import { GRS80, INTL1924, WGS84, meridionalArc } from './ellipsoid.js';
import { direct, geodesicDistance, geodesicPathLength, inverse } from './vincenty.js';
import { distance as sphericalDistance } from './spherical.js';
import { antipode, latLng, samePlace } from './types.js';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('inverse', () => {
  it('reports zero for coincident positions', () => {
    const solution = inverse(latLng(4, 52), latLng(4, 52));
    expect(solution.distance).toBe(0);
    expect(solution.iterations).toBe(0);
  });

  it('is symmetric in distance', () => {
    const next = rng(5);
    for (let i = 0; i < 40; i += 1) {
      const a = latLng(next() * 360 - 180, (next() * 2 - 1) * 70);
      const b = latLng(next() * 360 - 180, (next() * 2 - 1) * 70);
      expect(inverse(a, b).distance).toBeCloseTo(inverse(b, a).distance, 6);
    }
  });

  it('swaps the two bearings when the endpoints are swapped', () => {
    const a = latLng(-3.2, 55.9);
    const b = latLng(14.5, 40.8);
    const there = inverse(a, b);
    const back = inverse(b, a);
    expect(bearingDelta(there.finalBearing, back.initialBearing + 180)).toBeCloseTo(0, 6);
    expect(bearingDelta(there.initialBearing, back.finalBearing + 180)).toBeCloseTo(0, 6);
  });

  it('measures a meridian arc as the ellipsoid says it should', () => {
    // The meridian is the one geodesic whose length has a closed form, so this
    // checks Vincenty against a formula that shares none of its code.
    for (const lat of [10, 35, 60, 85]) {
      const expected = meridionalArc(WGS84, (lat * Math.PI) / 180);
      expect(geodesicDistance(latLng(9, 0), latLng(9, lat))).toBeCloseTo(expected, 3);
    }
  });

  it('measures the equator as a circle of radius a', () => {
    const quarter = (Math.PI / 2) * WGS84.a;
    expect(geodesicDistance(latLng(0, 0), latLng(90, 0))).toBeCloseTo(quarter, 3);
  });

  it('heads due east along the equator and due north up a meridian', () => {
    expect(inverse(latLng(0, 0), latLng(20, 0)).initialBearing).toBeCloseTo(90, 9);
    expect(inverse(latLng(11, 10), latLng(11, 40)).initialBearing).toBeCloseTo(0, 9);
  });

  it('stays within the documented 0.6 per cent of the spherical answer', () => {
    const next = rng(6);
    for (let i = 0; i < 60; i += 1) {
      const a = latLng(next() * 360 - 180, (next() * 2 - 1) * 75);
      const b = latLng(next() * 360 - 180, (next() * 2 - 1) * 75);
      const ellipsoidal = inverse(a, b).distance;
      const spherical = sphericalDistance(a, b);
      if (ellipsoidal < 1) continue;
      expect(Math.abs(ellipsoidal - spherical) / ellipsoidal).toBeLessThan(0.006);
    }
  });

  it('refuses to answer for nearly antipodal positions', () => {
    const a = latLng(0, 0);
    const nearlyOpposite = latLng(179.7, 0.4);
    expect(() => inverse(a, nearlyOpposite)).toThrow();
    try {
      inverse(a, nearlyOpposite);
    } catch (err) {
      expect(isGeoError(err, 'NON_CONVERGENT')).toBe(true);
    }
  });

  it('converges well inside its budget for ordinary separations', () => {
    const solution = inverse(latLng(-74, 40.7), latLng(2.35, 48.86));
    expect(solution.iterations).toBeLessThan(10);
    expect(solution.iterations).toBeGreaterThan(0);
  });

  it('answers differently on different ellipsoids', () => {
    const a = latLng(-1, 51);
    const b = latLng(30, 60);
    const wgs = geodesicDistance(a, b, WGS84);
    const intl = geodesicDistance(a, b, INTL1924);
    expect(Math.abs(wgs - intl)).toBeGreaterThan(1);
    // GRS80 and WGS84 differ only in the last digits of the flattening.
    expect(geodesicDistance(a, b, GRS80)).toBeCloseTo(wgs, 3);
  });
});

describe('direct', () => {
  it('inverts the inverse solution', () => {
    const next = rng(9);
    for (let i = 0; i < 50; i += 1) {
      const a = latLng(next() * 360 - 180, (next() * 2 - 1) * 70);
      const b = latLng(next() * 360 - 180, (next() * 2 - 1) * 70);
      let solved;
      try {
        solved = inverse(a, b);
      } catch {
        continue; // nearly antipodal; the inverse refuses and so does this check
      }
      const arrived = direct(a, solved.initialBearing, solved.distance);
      expect(samePlace(arrived.point, b, 1e-7)).toBe(true);
      expect(bearingDelta(arrived.finalBearing, solved.finalBearing)).toBeCloseTo(0, 5);
    }
  });

  it('travels up a meridian by the meridian arc', () => {
    const arrived = direct(latLng(23, 0), 0, meridionalArc(WGS84, (45 * Math.PI) / 180));
    expect(arrived.point.lat).toBeCloseTo(45, 7);
    expect(arrived.point.lon).toBeCloseTo(23, 7);
  });

  it('stays on the equator when heading due east from it', () => {
    const arrived = direct(latLng(0, 0), 90, 1_000_000);
    expect(arrived.point.lat).toBeCloseTo(0, 9);
    expect(arrived.finalBearing).toBeCloseTo(90, 6);
  });

  it('moves nowhere for a zero distance', () => {
    const origin = latLng(8, 47);
    expect(samePlace(direct(origin, 123, 0).point, origin, 1e-9)).toBe(true);
  });

  it('refuses a non-finite distance', () => {
    expect(() => direct(latLng(0, 0), 0, Infinity)).toThrow();
  });

  it('crosses the antimeridian without leaving the valid range', () => {
    const arrived = direct(latLng(179.5, 0), 90, 200_000);
    expect(arrived.point.lon).toBeLessThan(0);
    expect(arrived.point.lon).toBeGreaterThanOrEqual(-180);
  });
});

describe('geodesicPathLength', () => {
  it('is zero for a path too short to have a leg', () => {
    expect(geodesicPathLength([])).toBe(0);
    expect(geodesicPathLength([latLng(0, 0)])).toBe(0);
  });

  it('sums its legs and exceeds the direct line', () => {
    const path = [latLng(0, 0), latLng(10, 20), latLng(20, 0)];
    expect(geodesicPathLength(path)).toBeCloseTo(
      geodesicDistance(path[0]!, path[1]!) + geodesicDistance(path[1]!, path[2]!),
      6,
    );
    expect(geodesicPathLength(path)).toBeGreaterThan(geodesicDistance(path[0]!, path[2]!));
  });

  it('is unchanged by reversing the path', () => {
    const path = [latLng(-10, -10), latLng(5, 15), latLng(40, 32)];
    expect(geodesicPathLength(path)).toBeCloseTo(geodesicPathLength([...path].reverse()), 6);
  });
});

describe('the two models against each other', () => {
  it('holds the documented bound for short lines too, which are the worst case', () => {
    const next = rng(31);
    let checked = 0;
    for (let i = 0; i < 200 && checked < 40; i += 1) {
      const a = latLng(next() * 360 - 180, (next() * 2 - 1) * 60);
      const bearing = next() * 360;
      const metres = 1000 + next() * 999_000;
      const b = direct(a, bearing, metres).point;
      if (samePlace(a, antipode(b), 1e-3)) continue;
      const spherical = sphericalDistance(a, b);
      expect(Math.abs(spherical - metres) / metres).toBeLessThan(0.006);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(30);
  });
});
