import { describe, expect, it } from 'vitest';
import { EARTH_MEAN_RADIUS_M } from '../core/constants.js';
import { isGeoError } from '../core/errors.js';
import { toRadians } from '../core/units.js';
import {
  AIRY1830,
  GRS80,
  INTL1924,
  WGS84,
  authalicRadius,
  ellipsoidByName,
  gaussianRadius,
  knownEllipsoids,
  meridionalArc,
  meridionalRadius,
  primeVerticalRadius,
} from './ellipsoid.js';

describe('derived parameters', () => {
  it('derives every parameter from a and 1/f consistently', () => {
    for (const e of knownEllipsoids()) {
      expect(e.f).toBeCloseTo(1 / e.invF, 15);
      expect(e.b).toBeCloseTo(e.a * (1 - e.f), 9);
      expect(e.e2).toBeCloseTo(e.f * (2 - e.f), 15);
      expect(e.e2).toBeCloseTo(1 - (e.b * e.b) / (e.a * e.a), 12);
      expect(e.ep2).toBeCloseTo(e.e2 / (1 - e.e2), 15);
    }
  });

  it('keeps every ellipsoid oblate and nearly spherical', () => {
    for (const e of knownEllipsoids()) {
      expect(e.b).toBeLessThan(e.a);
      expect(e.f).toBeGreaterThan(0);
      expect(e.f).toBeLessThan(0.004);
    }
  });

  it('gives INTL1924 an exact flattening', () => {
    expect(INTL1924.f).toBe(1 / 297);
  });

  it('separates WGS84 and GRS80 only in the flattening', () => {
    expect(GRS80.a).toBe(WGS84.a);
    expect(GRS80.invF).not.toBe(WGS84.invF);
    expect(Math.abs(GRS80.b - WGS84.b)).toBeLessThan(0.001);
  });
});

describe('registry lookup', () => {
  it('finds an ellipsoid by name, ignoring case and surrounding space', () => {
    expect(ellipsoidByName('wgs84')).toBe(WGS84);
    expect(ellipsoidByName('  GRS80 ')).toBe(GRS80);
  });

  it('refuses an unknown name with UNKNOWN_DATUM', () => {
    expect(() => ellipsoidByName('NOPE')).toThrow();
    try {
      ellipsoidByName('NOPE');
    } catch (err) {
      expect(isGeoError(err, 'UNKNOWN_DATUM')).toBe(true);
    }
  });

  it('lists every ellipsoid it can resolve', () => {
    for (const e of knownEllipsoids()) {
      expect(ellipsoidByName(e.name)).toBe(e);
    }
    expect(knownEllipsoids().length).toBeGreaterThanOrEqual(6);
  });
});

describe('radii of curvature', () => {
  it('orders the meridional radius below the prime vertical away from the pole', () => {
    for (const lat of [0, 15, 30, 45, 60, 75, 89]) {
      const phi = toRadians(lat);
      expect(meridionalRadius(WGS84, phi)).toBeLessThan(primeVerticalRadius(WGS84, phi));
    }
  });

  it('makes the two radii agree at the pole', () => {
    const phi = toRadians(90);
    expect(meridionalRadius(WGS84, phi)).toBeCloseTo(primeVerticalRadius(WGS84, phi), 6);
  });

  it('equals a at the equator for the prime vertical', () => {
    expect(primeVerticalRadius(WGS84, 0)).toBeCloseTo(WGS84.a, 9);
  });

  it('puts the Gaussian radius between the two principal radii', () => {
    for (const lat of [5, 25, 55, 80]) {
      const phi = toRadians(lat);
      const m = meridionalRadius(WGS84, phi);
      const n = primeVerticalRadius(WGS84, phi);
      const g = gaussianRadius(WGS84, phi);
      expect(g).toBeGreaterThan(m);
      expect(g).toBeLessThan(n);
    }
  });

  it('increases the meridional radius monotonically towards the pole', () => {
    let previous = meridionalRadius(WGS84, 0);
    for (let lat = 5; lat <= 90; lat += 5) {
      const current = meridionalRadius(WGS84, toRadians(lat));
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
  });
});

describe('meridional arc', () => {
  it('is zero at the equator and odd about it', () => {
    expect(meridionalArc(WGS84, 0)).toBeCloseTo(0, 9);
    for (const lat of [10, 45, 72]) {
      expect(meridionalArc(WGS84, toRadians(-lat))).toBeCloseTo(
        -meridionalArc(WGS84, toRadians(lat)),
        6,
      );
    }
  });

  it('agrees with a numerically integrated meridian to a millimetre', () => {
    // Integrate the meridional radius directly; the series in the implementation
    // is not used here, so agreement is evidence about the series.
    const steps = 200000;
    for (const lat of [30, 60, 90]) {
      const target = toRadians(lat);
      const h = target / steps;
      let sum = 0;
      for (let i = 0; i < steps; i += 1) {
        // Simpson's rule over each step.
        const x0 = i * h;
        const x1 = x0 + h / 2;
        const x2 = x0 + h;
        sum +=
          (h / 6) *
          (meridionalRadius(WGS84, x0) +
            4 * meridionalRadius(WGS84, x1) +
            meridionalRadius(WGS84, x2));
      }
      expect(meridionalArc(WGS84, target)).toBeCloseTo(sum, 3);
    }
  });

  it('puts the quarter meridian near ten thousand kilometres', () => {
    // The metre was once defined as a ten-millionth of this quantity.
    const quarter = meridionalArc(WGS84, toRadians(90));
    expect(quarter).toBeGreaterThan(10001000);
    expect(quarter).toBeLessThan(10002500);
  });

  it('increases monotonically with latitude', () => {
    let previous = -Infinity;
    for (let lat = -90; lat <= 90; lat += 3) {
      const current = meridionalArc(WGS84, toRadians(lat));
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
  });
});

describe('authalic radius', () => {
  it('reproduces the mean radius constant from the GRS80 parameters', () => {
    // The constant in core/constants.ts is this quantity; deriving it here means
    // the two cannot drift apart unnoticed.
    expect(authalicRadius(GRS80)).toBeCloseTo(EARTH_MEAN_RADIUS_M, 3);
  });

  it('lies between the semi-minor and semi-major axes', () => {
    for (const e of knownEllipsoids()) {
      expect(authalicRadius(e)).toBeGreaterThan(e.b);
      expect(authalicRadius(e)).toBeLessThan(e.a);
    }
  });

  it('differs between ellipsoids with different axes', () => {
    expect(authalicRadius(AIRY1830)).not.toBeCloseTo(authalicRadius(WGS84), 0);
  });
});
