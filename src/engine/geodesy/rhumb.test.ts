import { describe, expect, it } from 'vitest';
import { EARTH_MEAN_RADIUS_M } from '../core/constants.js';
import { isGeoError } from '../core/errors.js';
import { bearingDelta, toRadians } from '../core/units.js';
import {
  rhumbBearing,
  rhumbDestination,
  rhumbDistance,
  rhumbMidpoint,
  rhumbPathLength,
  stretchedLatitude,
} from './rhumb.js';
import { distance as greatCircleDistance } from './spherical.js';
import { latLng, samePlace } from './types.js';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('stretchedLatitude', () => {
  it('is zero at the equator and odd about it', () => {
    expect(stretchedLatitude(0)).toBeCloseTo(0, 15);
    for (const lat of [10, 45, 70]) {
      expect(stretchedLatitude(toRadians(-lat))).toBeCloseTo(
        -stretchedLatitude(toRadians(lat)),
        12,
      );
    }
  });

  it('grows without bound towards the pole', () => {
    expect(stretchedLatitude(toRadians(89))).toBeGreaterThan(4);
    expect(stretchedLatitude(toRadians(89.999))).toBeGreaterThan(10);
  });

  it('increases monotonically', () => {
    let previous = -Infinity;
    for (let lat = -85; lat <= 85; lat += 5) {
      const current = stretchedLatitude(toRadians(lat));
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
  });
});

describe('rhumbDistance', () => {
  it('is zero between a position and itself', () => {
    expect(rhumbDistance(latLng(9, 9), latLng(9, 9))).toBeCloseTo(0, 9);
  });

  it('is symmetric', () => {
    const next = rng(3);
    for (let i = 0; i < 40; i += 1) {
      const a = latLng(next() * 360 - 180, (next() * 2 - 1) * 80);
      const b = latLng(next() * 360 - 180, (next() * 2 - 1) * 80);
      expect(rhumbDistance(a, b)).toBeCloseTo(rhumbDistance(b, a), 6);
    }
  });

  it('matches the great circle along a meridian, where the two coincide', () => {
    const a = latLng(17, -20);
    const b = latLng(17, 55);
    expect(rhumbDistance(a, b)).toBeCloseTo(greatCircleDistance(a, b), 3);
  });

  it('matches the great circle along the equator', () => {
    const a = latLng(-30, 0);
    const b = latLng(40, 0);
    expect(rhumbDistance(a, b)).toBeCloseTo(greatCircleDistance(a, b), 3);
  });

  it('is never shorter than the great circle', () => {
    const next = rng(4);
    for (let i = 0; i < 80; i += 1) {
      const a = latLng(next() * 360 - 180, (next() * 2 - 1) * 75);
      const b = latLng(next() * 360 - 180, (next() * 2 - 1) * 75);
      expect(rhumbDistance(a, b)).toBeGreaterThanOrEqual(greatCircleDistance(a, b) - 1e-6);
    }
  });

  it('is strictly longer than the great circle on a slanted high-latitude course', () => {
    const a = latLng(-60, 60);
    const b = latLng(60, 60);
    expect(rhumbDistance(a, b)).toBeGreaterThan(greatCircleDistance(a, b) * 1.01);
  });

  it('uses the cos-phi limit rather than dividing by zero on a parallel', () => {
    // dPhi and dPsi are both exactly zero here, so the ratio is 0/0.
    const along = rhumbDistance(latLng(0, 60), latLng(10, 60));
    expect(Number.isFinite(along)).toBe(true);
    // Ten degrees of longitude at 60 degrees north is ten degrees times cos 60.
    const expected = toRadians(10) * Math.cos(toRadians(60)) * EARTH_MEAN_RADIUS_M;
    expect(along).toBeCloseTo(expected, 3);
  });

  it('takes the short way across the antimeridian', () => {
    const across = rhumbDistance(latLng(179, 10), latLng(-179, 10));
    const equivalent = rhumbDistance(latLng(0, 10), latLng(2, 10));
    expect(across).toBeCloseTo(equivalent, 3);
  });
});

describe('rhumbBearing', () => {
  it('is due north up a meridian and due south down it', () => {
    expect(rhumbBearing(latLng(5, 0), latLng(5, 30))).toBeCloseTo(0, 9);
    expect(rhumbBearing(latLng(5, 30), latLng(5, 0))).toBeCloseTo(180, 9);
  });

  it('is due east along a parallel at any latitude, unlike the great circle', () => {
    for (const lat of [0, 30, 60, 80]) {
      expect(rhumbBearing(latLng(0, lat), latLng(20, lat))).toBeCloseTo(90, 9);
      expect(rhumbBearing(latLng(20, lat), latLng(0, lat))).toBeCloseTo(270, 9);
    }
  });

  it('reverses exactly, which a great-circle bearing does not', () => {
    const next = rng(8);
    for (let i = 0; i < 40; i += 1) {
      const a = latLng(next() * 360 - 180, (next() * 2 - 1) * 70);
      const b = latLng(next() * 360 - 180, (next() * 2 - 1) * 70);
      if (samePlace(a, b)) continue;
      expect(bearingDelta(rhumbBearing(a, b) + 180, rhumbBearing(b, a))).toBeCloseTo(0, 6);
    }
  });

  it('refuses coincident positions', () => {
    const p = latLng(1, 1);
    try {
      rhumbBearing(p, p);
      expect.unreachable();
    } catch (err) {
      expect(isGeoError(err, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });
});

describe('rhumbDestination', () => {
  it('inverts bearing and distance', () => {
    const next = rng(12);
    for (let i = 0; i < 60; i += 1) {
      const origin = latLng(next() * 360 - 180, (next() * 2 - 1) * 60);
      const bearing = next() * 360;
      const metres = 1000 + next() * 2_000_000;
      let arrived;
      try {
        arrived = rhumbDestination(origin, bearing, metres);
      } catch {
        continue; // the course would cross a pole
      }
      expect(rhumbDistance(origin, arrived)).toBeCloseTo(metres, 3);
      expect(bearingDelta(rhumbBearing(origin, arrived), bearing)).toBeCloseTo(0, 6);
    }
  });

  it('stays on the parallel when heading due east', () => {
    const arrived = rhumbDestination(latLng(0, 45), 90, 500_000);
    expect(arrived.lat).toBeCloseTo(45, 9);
    expect(arrived.lon).toBeGreaterThan(0);
  });

  it('stays on the meridian when heading due north', () => {
    const arrived = rhumbDestination(latLng(33, 10), 0, 500_000);
    expect(arrived.lon).toBeCloseTo(33, 9);
    expect(arrived.lat).toBeGreaterThan(10);
  });

  it('refuses a course that would cross a pole', () => {
    try {
      rhumbDestination(latLng(0, 89), 0, 500_000);
      expect.unreachable();
    } catch (err) {
      expect(isGeoError(err, 'PROJECTION_DOMAIN')).toBe(true);
    }
  });

  it('refuses a non-finite distance', () => {
    expect(() => rhumbDestination(latLng(0, 0), 45, Number.NaN)).toThrow();
  });

  it('moves nowhere for a zero distance', () => {
    const origin = latLng(-8, 12);
    expect(samePlace(rhumbDestination(origin, 200, 0), origin, 1e-12)).toBe(true);
  });
});

describe('rhumbMidpoint', () => {
  it('lies half way along the course', () => {
    const a = latLng(-10, 20);
    const b = latLng(40, 50);
    const m = rhumbMidpoint(a, b);
    expect(rhumbDistance(a, m)).toBeCloseTo(rhumbDistance(m, b), 3);
  });

  it('keeps the same bearing on both halves', () => {
    const a = latLng(-10, 20);
    const b = latLng(40, 50);
    const m = rhumbMidpoint(a, b);
    expect(bearingDelta(rhumbBearing(a, m), rhumbBearing(m, b))).toBeCloseTo(0, 6);
  });

  it('halves a parallel course without dividing by zero', () => {
    const m = rhumbMidpoint(latLng(0, 40), latLng(20, 40));
    expect(m.lat).toBeCloseTo(40, 9);
    expect(m.lon).toBeCloseTo(10, 6);
  });

  it('crosses the antimeridian the short way', () => {
    const m = rhumbMidpoint(latLng(179, 0), latLng(-179, 0));
    expect(Math.abs(Math.abs(m.lon) - 180)).toBeLessThan(1e-6);
  });
});

describe('rhumbPathLength', () => {
  it('is zero for a path with no legs', () => {
    expect(rhumbPathLength([])).toBe(0);
    expect(rhumbPathLength([latLng(0, 0)])).toBe(0);
  });

  it('sums its legs', () => {
    const path = [latLng(0, 0), latLng(10, 10), latLng(20, 5)];
    expect(rhumbPathLength(path)).toBeCloseTo(
      rhumbDistance(path[0]!, path[1]!) + rhumbDistance(path[1]!, path[2]!),
      6,
    );
  });

  it('is at least as long as the same path on great circles', () => {
    const path = [latLng(-60, 55), latLng(0, 60), latLng(60, 55)];
    let greatCircle = 0;
    for (let i = 1; i < path.length; i += 1) {
      greatCircle += greatCircleDistance(path[i - 1]!, path[i]!);
    }
    expect(rhumbPathLength(path)).toBeGreaterThan(greatCircle);
  });
});
