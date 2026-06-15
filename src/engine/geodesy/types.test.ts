import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  antipode,
  bounds,
  boundsCenter,
  boundsContain,
  boundsHeight,
  boundsIntersect,
  boundsOf,
  boundsPad,
  boundsUnion,
  boundsWidth,
  crossesAntimeridian,
  fromPosition,
  latLng,
  samePlace,
  toPosition,
} from './types.js';

describe('latLng', () => {
  it('folds the longitude and keeps the latitude', () => {
    expect(latLng(190, 45)).toEqual({ lon: -170, lat: 45 });
    expect(latLng(-190, -45)).toEqual({ lon: 170, lat: -45 });
  });

  it('refuses a latitude past the pole', () => {
    expect(() => latLng(0, 91)).toThrow();
    try {
      latLng(0, 91);
    } catch (err) {
      expect(isGeoError(err, 'INVALID_LATITUDE')).toBe(true);
    }
  });

  it('round-trips through the array form', () => {
    const p = latLng(12.5, -3.25);
    expect(fromPosition(toPosition(p))).toEqual(p);
    expect(toPosition(p)).toEqual([12.5, -3.25]);
  });

  it('orders longitude before latitude in the array form', () => {
    expect(toPosition(latLng(100, 5))[0]).toBe(100);
  });
});

describe('samePlace', () => {
  it('accepts the two spellings of the antimeridian', () => {
    expect(samePlace(latLng(180, 10), latLng(-180, 10))).toBe(true);
  });

  it('treats every longitude at the pole as the same place', () => {
    expect(samePlace(latLng(0, 90), latLng(140, 90))).toBe(true);
    expect(samePlace(latLng(0, -90), latLng(-77, -90))).toBe(true);
  });

  it('separates positions further apart than the tolerance', () => {
    expect(samePlace(latLng(0, 0), latLng(0.001, 0))).toBe(false);
    expect(samePlace(latLng(0, 0), latLng(0, 0.001))).toBe(false);
  });
});

describe('antipode', () => {
  it('flips both coordinates', () => {
    expect(antipode(latLng(0, 0))).toEqual({ lon: -180, lat: -0 });
    expect(antipode(latLng(30, 40)).lat).toBe(-40);
  });

  it('is its own inverse', () => {
    for (const p of [latLng(0, 0), latLng(45, 45), latLng(-120, -12)]) {
      expect(samePlace(antipode(antipode(p)), p, 1e-12)).toBe(true);
    }
  });
});

describe('bounds construction', () => {
  it('refuses a north edge below the south edge', () => {
    expect(() => bounds(0, 10, 10, 5)).toThrow();
    try {
      bounds(0, 10, 10, 5);
    } catch (err) {
      expect(isGeoError(err, 'INVALID_BOUNDS')).toBe(true);
    }
  });

  it('refuses a non-finite edge', () => {
    expect(() => bounds(0, 0, Number.NaN, 10)).toThrow();
  });

  it('allows a degenerate box', () => {
    const b = bounds(5, 5, 5, 5);
    expect(boundsWidth(b)).toBe(0);
    expect(boundsHeight(b)).toBe(0);
  });
});

describe('bounds spanning the antimeridian', () => {
  const wrapped = bounds(170, -10, -170, 10);
  const plain = bounds(-10, -10, 10, 10);

  it('recognises the wrap', () => {
    expect(crossesAntimeridian(wrapped)).toBe(true);
    expect(crossesAntimeridian(plain)).toBe(false);
  });

  it('measures the short width across the wrap, not the long one', () => {
    expect(boundsWidth(wrapped)).toBeCloseTo(20, 9);
    expect(boundsWidth(plain)).toBeCloseTo(20, 9);
  });

  it('centres the wrapped box on the antimeridian', () => {
    expect(boundsCenter(wrapped).lon).toBeCloseTo(-180, 9);
    expect(boundsCenter(plain).lon).toBeCloseTo(0, 9);
  });

  it('contains points on both sides of the wrap and excludes the far side', () => {
    expect(boundsContain(wrapped, latLng(175, 0))).toBe(true);
    expect(boundsContain(wrapped, latLng(-175, 0))).toBe(true);
    expect(boundsContain(wrapped, latLng(0, 0))).toBe(false);
  });

  it('excludes a point outside the latitude range regardless of longitude', () => {
    expect(boundsContain(wrapped, latLng(175, 40))).toBe(false);
  });
});

describe('boundsOf', () => {
  it('refuses an empty set', () => {
    expect(() => boundsOf([])).toThrow();
    try {
      boundsOf([]);
    } catch (err) {
      expect(isGeoError(err, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });

  it('bounds a simple cluster', () => {
    const b = boundsOf([latLng(-5, -5), latLng(5, 5), latLng(0, 2)]);
    expect(b.west).toBeCloseTo(-5, 9);
    expect(b.east).toBeCloseTo(5, 9);
    expect(b.south).toBeCloseTo(-5, 9);
    expect(b.north).toBeCloseTo(5, 9);
  });

  it('picks the short way round for a cluster straddling the antimeridian', () => {
    const b = boundsOf([latLng(179, 0), latLng(-179, 1)]);
    expect(crossesAntimeridian(b)).toBe(true);
    expect(boundsWidth(b)).toBeCloseTo(2, 9);
  });

  it('contains every position it was built from', () => {
    const points = [latLng(179, 0), latLng(-179, 1), latLng(178, -3)];
    const b = boundsOf(points);
    for (const p of points) {
      expect(boundsContain(b, p)).toBe(true);
    }
  });

  it('bounds a single position as a degenerate box', () => {
    const b = boundsOf([latLng(33, 44)]);
    expect(boundsWidth(b)).toBeCloseTo(0, 9);
    expect(boundsContain(b, latLng(33, 44))).toBe(true);
  });
});

describe('boundsUnion', () => {
  it('contains both inputs', () => {
    const a = bounds(-10, -10, 0, 0);
    const b = bounds(5, 5, 10, 10);
    const u = boundsUnion(a, b);
    expect(boundsContain(u, latLng(-10, -10))).toBe(true);
    expect(boundsContain(u, latLng(10, 10))).toBe(true);
  });

  it('is idempotent', () => {
    const a = bounds(-10, -10, 0, 0);
    expect(boundsUnion(a, a)).toEqual(a);
  });
});

describe('boundsPad', () => {
  it('grows the box on every side', () => {
    const padded = boundsPad(bounds(-1, -1, 1, 1), 2);
    expect(padded.south).toBeCloseTo(-3, 9);
    expect(padded.north).toBeCloseTo(3, 9);
    expect(boundsWidth(padded)).toBeCloseTo(6, 9);
  });

  it('clamps at the poles rather than passing them', () => {
    const padded = boundsPad(bounds(-1, -89, 1, 89), 5);
    expect(padded.south).toBe(-90);
    expect(padded.north).toBe(90);
  });

  it('saturates at full width instead of wrapping past itself', () => {
    const padded = boundsPad(bounds(-10, -10, 10, 10), 200);
    expect(boundsWidth(padded)).toBeCloseTo(360, 6);
  });

  it('refuses non-finite padding', () => {
    expect(() => boundsPad(bounds(0, 0, 1, 1), Infinity)).toThrow();
  });
});

describe('boundsIntersect', () => {
  it('detects overlap and separation', () => {
    expect(boundsIntersect(bounds(0, 0, 10, 10), bounds(5, 5, 15, 15))).toBe(true);
    expect(boundsIntersect(bounds(0, 0, 10, 10), bounds(20, 20, 30, 30))).toBe(false);
  });

  it('counts a shared edge as intersecting', () => {
    expect(boundsIntersect(bounds(0, 0, 10, 10), bounds(10, 0, 20, 10))).toBe(true);
  });

  it('separates boxes that only fail on latitude', () => {
    expect(boundsIntersect(bounds(0, 0, 10, 10), bounds(0, 20, 10, 30))).toBe(false);
  });

  it('handles a wrapped box against a plain one on either side', () => {
    const wrapped = bounds(170, -10, -170, 10);
    expect(boundsIntersect(wrapped, bounds(175, 0, 178, 5))).toBe(true);
    expect(boundsIntersect(wrapped, bounds(-178, 0, -175, 5))).toBe(true);
    expect(boundsIntersect(wrapped, bounds(0, 0, 10, 5))).toBe(false);
  });

  it('is symmetric', () => {
    const pairs: Array<[ReturnType<typeof bounds>, ReturnType<typeof bounds>]> = [
      [bounds(0, 0, 10, 10), bounds(5, 5, 15, 15)],
      [bounds(170, -10, -170, 10), bounds(175, 0, 178, 5)],
      [bounds(0, 0, 1, 1), bounds(50, 50, 60, 60)],
    ];
    for (const [a, b] of pairs) {
      expect(boundsIntersect(a, b)).toBe(boundsIntersect(b, a));
    }
  });
});
