import { describe, expect, it } from 'vitest';
import { EARTH_MEAN_RADIUS_M } from '../core/constants.js';
import { isGeoError } from '../core/errors.js';
import { bearingDelta } from '../core/units.js';
import {
  alongTrackDistance,
  crossTrackDistance,
  destination,
  distance,
  finalBearing,
  initialBearing,
  interpolate,
  midpoint,
  pathLength,
} from './spherical.js';
import { antipode, latLng, samePlace } from './types.js';

/** A deterministic pseudo-random generator, so failures reproduce exactly. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function samplePositions(count: number, seed: number, maxLat = 85) {
  const next = rng(seed);
  return Array.from({ length: count }, () => latLng(next() * 360 - 180, (next() * 2 - 1) * maxLat));
}

describe('distance', () => {
  it('is zero between a position and itself', () => {
    for (const p of samplePositions(40, 11)) {
      expect(distance(p, p)).toBeCloseTo(0, 9);
    }
  });

  it('is symmetric', () => {
    const a = samplePositions(40, 12);
    const b = samplePositions(40, 13);
    for (let i = 0; i < a.length; i += 1) {
      expect(distance(a[i]!, b[i]!)).toBeCloseTo(distance(b[i]!, a[i]!), 6);
    }
  });

  it('keeps its precision at metre scale, where the law of cosines would not', () => {
    const origin = latLng(7.5, 47.5);
    for (const metres of [0.001, 0.01, 1, 10, 100]) {
      const far = destination(origin, 33, metres);
      expect(distance(origin, far)).toBeCloseTo(metres, 6);
    }
  });

  it('measures a quarter of the circumference from the equator to the pole', () => {
    const quarter = (Math.PI / 2) * EARTH_MEAN_RADIUS_M;
    expect(distance(latLng(0, 0), latLng(0, 90))).toBeCloseTo(quarter, 3);
    expect(distance(latLng(123, 0), latLng(123, 90))).toBeCloseTo(quarter, 3);
  });

  it('measures half the circumference between antipodes', () => {
    // Haversine loses a little precision at the antipodes, where the two square
    // roots it takes are of numbers near 1 and 0. A metre out of twenty thousand
    // kilometres is the size of that loss, and it is the reason the ellipsoidal
    // model refuses to answer here at all rather than returning its last iterate.
    const half = Math.PI * EARTH_MEAN_RADIUS_M;
    for (const p of samplePositions(20, 14)) {
      expect(Math.abs(distance(p, antipode(p)) - half)).toBeLessThan(1);
    }
  });

  it('obeys the triangle inequality', () => {
    const a = samplePositions(30, 21);
    const b = samplePositions(30, 22);
    const c = samplePositions(30, 23);
    for (let i = 0; i < a.length; i += 1) {
      const direct = distance(a[i]!, c[i]!);
      const viaB = distance(a[i]!, b[i]!) + distance(b[i]!, c[i]!);
      expect(direct).toBeLessThanOrEqual(viaB + 1e-6);
    }
  });

  it('is unaffected by how the longitude is spelled', () => {
    expect(distance(latLng(179, 10), latLng(-179, 10))).toBeCloseTo(
      distance(latLng(179, 10), latLng(181, 10)),
      6,
    );
  });
});

describe('bearing', () => {
  it('heads due north up a meridian and due south back down it', () => {
    expect(initialBearing(latLng(10, 0), latLng(10, 20))).toBeCloseTo(0, 9);
    expect(initialBearing(latLng(10, 20), latLng(10, 0))).toBeCloseTo(180, 9);
  });

  it('heads due east along the equator', () => {
    expect(initialBearing(latLng(0, 0), latLng(20, 0))).toBeCloseTo(90, 9);
    expect(initialBearing(latLng(20, 0), latLng(0, 0))).toBeCloseTo(270, 9);
  });

  it('refuses a bearing between coincident positions', () => {
    const p = latLng(3, 4);
    expect(() => initialBearing(p, p)).toThrow();
    try {
      initialBearing(p, p);
    } catch (err) {
      expect(isGeoError(err, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('differs from the reverse bearing away from meridians and the equator', () => {
    // If the great circle were a straight line this would be exactly 180.
    const a = latLng(-5, 50);
    const b = latLng(60, 55);
    const spread = Math.abs(bearingDelta(initialBearing(a, b), finalBearing(a, b)));
    expect(spread).toBeGreaterThan(1);
  });

  it('agrees with the reverse bearing on a meridian, where the circle is symmetric', () => {
    const a = latLng(12, -30);
    const b = latLng(12, 40);
    expect(finalBearing(a, b)).toBeCloseTo(initialBearing(a, b), 6);
  });
});

describe('destination', () => {
  it('inverts distance and bearing', () => {
    const next = rng(77);
    for (let i = 0; i < 60; i += 1) {
      const origin = latLng(next() * 360 - 180, (next() * 2 - 1) * 80);
      const bearing = next() * 360;
      const metres = 1000 + next() * 4_000_000;
      const arrived = destination(origin, bearing, metres);
      expect(distance(origin, arrived)).toBeCloseTo(metres, 3);
      expect(bearingDelta(initialBearing(origin, arrived), bearing)).toBeCloseTo(0, 6);
    }
  });

  it('returns to the origin after travelling the full circumference', () => {
    const origin = latLng(20, 35);
    const circumference = 2 * Math.PI * EARTH_MEAN_RADIUS_M;
    expect(samePlace(destination(origin, 61, circumference), origin, 1e-6)).toBe(true);
  });

  it('moves nowhere for a zero distance', () => {
    const origin = latLng(20, 35);
    expect(samePlace(destination(origin, 61, 0), origin, 1e-12)).toBe(true);
  });

  it('treats a negative distance as travel on the reciprocal bearing', () => {
    const origin = latLng(-4, 22);
    const forward = destination(origin, 70, -250000);
    const backward = destination(origin, 250, 250000);
    expect(samePlace(forward, backward, 1e-9)).toBe(true);
  });

  it('refuses a non-finite distance', () => {
    expect(() => destination(latLng(0, 0), 0, Number.NaN)).toThrow();
  });
});

describe('midpoint and interpolation', () => {
  it('places the midpoint equidistant from both ends', () => {
    const a = samplePositions(30, 31, 70);
    const b = samplePositions(30, 32, 70);
    for (let i = 0; i < a.length; i += 1) {
      const m = midpoint(a[i]!, b[i]!);
      expect(distance(a[i]!, m)).toBeCloseTo(distance(b[i]!, m), 3);
    }
  });

  it('places the midpoint on the path', () => {
    const a = latLng(-71, 42);
    const b = latLng(2, 48);
    const m = midpoint(a, b);
    expect(distance(a, m) + distance(m, b)).toBeCloseTo(distance(a, b), 3);
  });

  it('refuses a midpoint between antipodes', () => {
    const a = latLng(30, 20);
    expect(() => midpoint(a, antipode(a))).toThrow();
    try {
      midpoint(a, antipode(a));
    } catch (err) {
      expect(isGeoError(err, 'DEGENERATE_GEOMETRY')).toBe(true);
    }
  });

  it('hits both endpoints exactly', () => {
    const a = latLng(-71, 42);
    const b = latLng(2, 48);
    expect(samePlace(interpolate(a, b, 0), a, 1e-9)).toBe(true);
    expect(samePlace(interpolate(a, b, 1), b, 1e-9)).toBe(true);
  });

  it('agrees with the midpoint at one half', () => {
    const a = latLng(-71, 42);
    const b = latLng(2, 48);
    expect(samePlace(interpolate(a, b, 0.5), midpoint(a, b), 1e-9)).toBe(true);
  });

  it('advances the distance in proportion to t', () => {
    const a = latLng(100, -10);
    const b = latLng(140, 30);
    const total = distance(a, b);
    for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      expect(distance(a, interpolate(a, b, t))).toBeCloseTo(total * t, 3);
    }
  });
});

describe('cross-track and along-track', () => {
  const start = latLng(0, 0);
  const end = latLng(10, 0);

  it('is zero for a point on the path', () => {
    expect(crossTrackDistance(latLng(5, 0), start, end)).toBeCloseTo(0, 6);
  });

  it('is signed by which side the point falls on', () => {
    const north = crossTrackDistance(latLng(5, 1), start, end);
    const south = crossTrackDistance(latLng(5, -1), start, end);
    expect(Math.sign(north)).toBe(-Math.sign(south));
    expect(Math.abs(north)).toBeCloseTo(Math.abs(south), 3);
  });

  it('measures the offset itself', () => {
    const offset = latLng(5, 0.5);
    expect(Math.abs(crossTrackDistance(offset, start, end))).toBeCloseTo(
      distance(latLng(5, 0), offset),
      0,
    );
  });

  it('reports how far along the path the foot lies', () => {
    expect(alongTrackDistance(latLng(5, 0.2), start, end)).toBeCloseTo(
      distance(start, latLng(5, 0)),
      0,
    );
  });

  it('goes negative when the foot lies behind the start', () => {
    expect(alongTrackDistance(latLng(-3, 0.2), start, end)).toBeLessThan(0);
  });

  it('refuses a path with coincident endpoints', () => {
    expect(() => crossTrackDistance(latLng(1, 1), start, start)).toThrow();
  });
});

describe('pathLength', () => {
  it('is zero for a path of fewer than two positions', () => {
    expect(pathLength([])).toBe(0);
    expect(pathLength([latLng(1, 2)])).toBe(0);
  });

  it('sums the legs', () => {
    const path = [latLng(0, 0), latLng(1, 0), latLng(1, 1)];
    expect(pathLength(path)).toBeCloseTo(
      distance(path[0]!, path[1]!) + distance(path[1]!, path[2]!),
      6,
    );
  });

  it('is unchanged by reversing the path', () => {
    const path = samplePositions(12, 91, 60);
    expect(pathLength(path)).toBeCloseTo(pathLength([...path].reverse()), 6);
  });

  it('never shrinks when a position is inserted', () => {
    const path = [latLng(0, 0), latLng(30, 30)];
    const denser = [latLng(0, 0), latLng(20, 5), latLng(30, 30)];
    expect(pathLength(denser)).toBeGreaterThanOrEqual(pathLength(path) - 1e-6);
  });
});
