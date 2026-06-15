import { describe, expect, it } from 'vitest';
import {
  approxEqual,
  assertLatitude,
  bearingDelta,
  clamp,
  clampLatitude,
  feetToMetres,
  inverseLerp,
  lerp,
  metresToFeet,
  metresToMiles,
  metresToNauticalMiles,
  milesToMetres,
  nauticalMilesToMetres,
  normalizeBearing,
  normalizeLongitude,
  normalizeRadians,
  roundTo,
  toDegrees,
  toRadians,
} from './units.js';
import { isGeoError } from './errors.js';

describe('angle conversion', () => {
  it('round-trips degrees through radians', () => {
    for (const d of [-180, -90.5, -1, 0, 1, 45, 89.9999, 180]) {
      expect(toDegrees(toRadians(d))).toBeCloseTo(d, 12);
    }
  });

  it('maps the quarter turn to pi/2', () => {
    expect(toRadians(90)).toBeCloseTo(Math.PI / 2, 15);
  });
});

describe('normalizeLongitude', () => {
  it('leaves interior values alone', () => {
    expect(normalizeLongitude(0)).toBe(0);
    expect(normalizeLongitude(-179.5)).toBe(-179.5);
    expect(normalizeLongitude(179.5)).toBe(179.5);
  });

  it('folds both antimeridian spellings onto -180', () => {
    expect(normalizeLongitude(180)).toBe(-180);
    expect(normalizeLongitude(-180)).toBe(-180);
    expect(normalizeLongitude(540)).toBe(-180);
  });

  it('wraps repeatedly without drift', () => {
    expect(normalizeLongitude(360 + 20)).toBeCloseTo(20, 12);
    expect(normalizeLongitude(-360 - 20)).toBeCloseTo(-20, 12);
    expect(normalizeLongitude(3600 + 45)).toBeCloseTo(45, 10);
  });

  it('never returns negative zero', () => {
    expect(Object.is(normalizeLongitude(360), 0)).toBe(true);
  });

  it('rejects a non-finite longitude', () => {
    expect(() => normalizeLongitude(Number.NaN)).toThrow();
    try {
      normalizeLongitude(Infinity);
    } catch (err) {
      expect(isGeoError(err, 'INVALID_LONGITUDE')).toBe(true);
    }
  });
});

describe('normalizeBearing', () => {
  it('keeps north at zero and folds a full turn onto it', () => {
    expect(normalizeBearing(0)).toBe(0);
    expect(normalizeBearing(360)).toBe(0);
    expect(normalizeBearing(-360)).toBe(0);
  });

  it('maps negatives into the upper half', () => {
    expect(normalizeBearing(-90)).toBe(270);
    expect(normalizeBearing(-1)).toBe(359);
  });

  it('keeps 180 rather than folding it', () => {
    expect(normalizeBearing(180)).toBe(180);
  });
});

describe('normalizeRadians', () => {
  it('folds into [-pi, pi)', () => {
    expect(normalizeRadians(Math.PI * 3)).toBeCloseTo(-Math.PI, 12);
    expect(normalizeRadians(-Math.PI * 3)).toBeCloseTo(-Math.PI, 12);
    expect(normalizeRadians(0.5)).toBeCloseTo(0.5, 15);
  });
});

describe('bearingDelta', () => {
  it('is signed and takes the short way round', () => {
    expect(bearingDelta(10, 20)).toBe(10);
    expect(bearingDelta(20, 10)).toBe(-10);
    expect(bearingDelta(350, 10)).toBe(20);
    expect(bearingDelta(10, 350)).toBe(-20);
  });

  it('resolves the exact half turn to +180', () => {
    expect(bearingDelta(0, 180)).toBe(180);
    expect(bearingDelta(180, 0)).toBe(180);
  });

  it('is antisymmetric away from the half turn', () => {
    for (const [a, b] of [
      [0, 30],
      [17, 200],
      [359, 4],
    ] as const) {
      if (Math.abs(bearingDelta(a, b)) !== 180) {
        expect(bearingDelta(a, b)).toBeCloseTo(-bearingDelta(b, a), 12);
      }
    }
  });
});

describe('latitude guards', () => {
  it('passes latitudes inside the range through unchanged', () => {
    expect(assertLatitude(0)).toBe(0);
    expect(assertLatitude(-90)).toBe(-90);
    expect(assertLatitude(90)).toBe(90);
  });

  it('rejects latitudes outside it', () => {
    expect(() => assertLatitude(90.0001)).toThrow();
    expect(() => assertLatitude(-90.0001)).toThrow();
    expect(() => assertLatitude(Number.NaN)).toThrow();
  });

  it('reports INVALID_LATITUDE', () => {
    try {
      assertLatitude(120);
    } catch (err) {
      expect(isGeoError(err, 'INVALID_LATITUDE')).toBe(true);
    }
  });

  it('clamps instead of throwing when asked to', () => {
    expect(clampLatitude(120)).toBe(90);
    expect(clampLatitude(-120)).toBe(-90);
    expect(clampLatitude(12)).toBe(12);
  });
});

describe('interpolation', () => {
  it('lerps the endpoints exactly', () => {
    expect(lerp(10, 20, 0)).toBe(10);
    expect(lerp(10, 20, 1)).toBe(20);
    expect(lerp(10, 20, 0.5)).toBe(15);
  });

  it('extrapolates outside [0, 1]', () => {
    expect(lerp(10, 20, 2)).toBe(30);
    expect(lerp(10, 20, -1)).toBe(0);
  });

  it('inverts lerp', () => {
    expect(inverseLerp(10, 20, 15)).toBe(0.5);
    expect(inverseLerp(10, 20, 10)).toBe(0);
  });

  it('returns 0 for a degenerate interval instead of dividing by zero', () => {
    expect(inverseLerp(5, 5, 5)).toBe(0);
    expect(Number.isFinite(inverseLerp(5, 5, 9))).toBe(true);
  });

  it('clamps to the interval', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(50, 0, 10)).toBe(10);
  });
});

describe('length conversion', () => {
  it('round-trips each unit', () => {
    for (const m of [0, 1, 1852, 100000]) {
      expect(nauticalMilesToMetres(metresToNauticalMiles(m))).toBeCloseTo(m, 9);
      expect(milesToMetres(metresToMiles(m))).toBeCloseTo(m, 9);
      expect(feetToMetres(metresToFeet(m))).toBeCloseTo(m, 9);
    }
  });

  it('uses the international definitions', () => {
    expect(metresToNauticalMiles(1852)).toBeCloseTo(1, 12);
    expect(metresToMiles(1609.344)).toBeCloseTo(1, 12);
    expect(metresToFeet(0.3048)).toBeCloseTo(1, 12);
  });
});

describe('roundTo', () => {
  it('rounds to the requested precision', () => {
    expect(roundTo(1.23456, 2)).toBe(1.23);
    expect(roundTo(1.23556, 2)).toBe(1.24);
  });

  it('breaks ties away from zero in both directions', () => {
    expect(roundTo(0.5, 0)).toBe(1);
    expect(roundTo(-0.5, 0)).toBe(-1);
    expect(roundTo(2.5, 0)).toBe(3);
    expect(roundTo(-2.5, 0)).toBe(-3);
  });

  it('is symmetric about zero', () => {
    for (const v of [0.15, 1.005, 12.3456, 89.99999]) {
      expect(roundTo(-v, 3)).toBe(-roundTo(v, 3));
    }
  });

  it('passes non-finite values straight through', () => {
    expect(Number.isNaN(roundTo(Number.NaN, 2))).toBe(true);
    expect(roundTo(Infinity, 2)).toBe(Infinity);
  });
});

describe('approxEqual', () => {
  it('accepts values within tolerance and rejects values outside it', () => {
    expect(approxEqual(1, 1 + 1e-12)).toBe(true);
    expect(approxEqual(1, 1.1)).toBe(false);
  });

  it('scales the tolerance with magnitude', () => {
    expect(approxEqual(1e9, 1e9 + 0.5, 1e-9)).toBe(true);
    expect(approxEqual(1e-9, 2e-9, 1e-9)).toBe(true);
  });

  it('never calls a non-finite value equal to a finite one', () => {
    expect(approxEqual(Infinity, 1e308)).toBe(false);
    expect(approxEqual(Number.NaN, Number.NaN)).toBe(false);
  });

  it('treats identical values as equal regardless of tolerance', () => {
    expect(approxEqual(Infinity, Infinity, 0)).toBe(true);
  });
});
