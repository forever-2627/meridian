import { describe, expect, it } from 'vitest';
import { WEB_MERCATOR_EXTENT_M, WEB_MERCATOR_MAX_LATITUDE } from '../core/constants.js';
import { isGeoError } from '../core/errors.js';
import { WGS84 } from '../geodesy/ellipsoid.js';
import { latLng, samePlace } from '../geodesy/types.js';
import { numericDistortion } from './types.js';
import { clampToWebMercator, webMercator } from './webMercator.js';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('web mercator forward', () => {
  it('sends the origin to the origin', () => {
    const p = webMercator.forward(latLng(0, 0));
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(0, 9);
  });

  it('sends the antimeridian to the documented plane extent', () => {
    // Passed raw rather than through latLng: a *position* at 180 folds to -180,
    // because a place has one spelling, but the plane's east edge is a distinct
    // point from its west edge and forward projects what it is given.
    expect(webMercator.forward({ lon: 180, lat: 0 }).x).toBeCloseTo(WEB_MERCATOR_EXTENT_M, 6);
    expect(webMercator.forward({ lon: -180, lat: 0 }).x).toBeCloseTo(-WEB_MERCATOR_EXTENT_M, 6);
  });

  it('folds a position at the antimeridian but not a raw longitude', () => {
    expect(webMercator.forward(latLng(180, 0)).x).toBeCloseTo(-WEB_MERCATOR_EXTENT_M, 6);
  });

  it('continues past the antimeridian so world copies can be drawn', () => {
    const oneWorld = 2 * WEB_MERCATOR_EXTENT_M;
    expect(webMercator.forward({ lon: 190, lat: 0 }).x).toBeCloseTo(
      webMercator.forward({ lon: -170, lat: 0 }).x + oneWorld,
      6,
    );
  });

  it('makes the plane square at the latitude limit', () => {
    // This is what the limit is for: y at the cutoff equals x at 180 degrees.
    const y = webMercator.forward(latLng(0, WEB_MERCATOR_MAX_LATITUDE)).y;
    expect(y).toBeCloseTo(WEB_MERCATOR_EXTENT_M, 3);
  });

  it('is linear in longitude', () => {
    const a = webMercator.forward(latLng(30, 12)).x;
    const b = webMercator.forward(latLng(60, 12)).x;
    const c = webMercator.forward(latLng(90, 12)).x;
    expect(b - a).toBeCloseTo(c - b, 6);
  });

  it('does not depend on latitude for x, nor on longitude for y', () => {
    expect(webMercator.forward(latLng(40, 0)).x).toBeCloseTo(
      webMercator.forward(latLng(40, 70)).x,
      6,
    );
    expect(webMercator.forward(latLng(0, 40)).y).toBeCloseTo(
      webMercator.forward(latLng(70, 40)).y,
      6,
    );
  });

  it('is odd in latitude', () => {
    for (const lat of [10, 45, 80]) {
      expect(webMercator.forward(latLng(0, -lat)).y).toBeCloseTo(
        -webMercator.forward(latLng(0, lat)).y,
        6,
      );
    }
  });

  it('uses the semi-major axis rather than a mean radius', () => {
    expect(webMercator.forward({ lon: 180, lat: 0 }).x / Math.PI).toBeCloseTo(WGS84.a, 6);
  });

  it('refuses a latitude past the limit', () => {
    expect(() => webMercator.forward(latLng(0, 86))).toThrow();
    try {
      webMercator.forward(latLng(0, 86));
    } catch (err) {
      expect(isGeoError(err, 'PROJECTION_DOMAIN')).toBe(true);
    }
  });

  it('accepts the limit itself', () => {
    expect(() => webMercator.forward(latLng(0, WEB_MERCATOR_MAX_LATITUDE))).not.toThrow();
    expect(() => webMercator.forward(latLng(0, -WEB_MERCATOR_MAX_LATITUDE))).not.toThrow();
  });
});

describe('web mercator round trip', () => {
  it('returns every position inside the domain to within a centimetre', () => {
    const next = rng(101);
    for (let i = 0; i < 500; i += 1) {
      const p = latLng(next() * 360 - 180, (next() * 2 - 1) * WEB_MERCATOR_MAX_LATITUDE);
      const back = webMercator.inverse(webMercator.forward(p));
      expect(samePlace(back, p, 1e-7)).toBe(true);
    }
  });

  it('round-trips the corners of the domain', () => {
    for (const lon of [-180, 0, 180]) {
      for (const lat of [-WEB_MERCATOR_MAX_LATITUDE, 0, WEB_MERCATOR_MAX_LATITUDE]) {
        const p = latLng(lon, lat);
        const back = webMercator.inverse(webMercator.forward(p));
        expect(back.lat).toBeCloseTo(p.lat, 7);
      }
    }
  });

  it('refuses non-finite plane coordinates', () => {
    expect(() => webMercator.inverse({ x: Number.NaN, y: 0 })).toThrow();
    expect(() => webMercator.inverse({ x: 0, y: Infinity })).toThrow();
  });
});

describe('web mercator distortion', () => {
  it('is conformal: the two scale factors agree and no angle is deformed', () => {
    for (const lat of [0, 20, 45, 70, 84]) {
      const d = webMercator.distortionAt(latLng(0, lat));
      expect(d.scaleMeridian).toBeCloseTo(d.scaleParallel, 12);
      expect(d.maxAngularDistortion).toBe(0);
    }
  });

  it('is exactly true at the equator', () => {
    const d = webMercator.distortionAt(latLng(0, 0));
    expect(d.scaleParallel).toBeCloseTo(1, 12);
    expect(d.areaScale).toBeCloseTo(1, 12);
  });

  it('doubles the linear scale at sixty degrees', () => {
    expect(webMercator.distortionAt(latLng(0, 60)).scaleParallel).toBeCloseTo(2, 9);
  });

  it('squares the linear scale into the area scale', () => {
    for (const lat of [15, 45, 75]) {
      const d = webMercator.distortionAt(latLng(0, lat));
      expect(d.areaScale).toBeCloseTo(d.scaleParallel ** 2, 9);
    }
  });

  it('grows monotonically away from the equator', () => {
    let previous = 0;
    for (let lat = 0; lat <= 84; lat += 6) {
      const k = webMercator.distortionAt(latLng(0, lat)).scaleParallel;
      expect(k).toBeGreaterThan(previous);
      previous = k;
    }
  });

  it('agrees with differencing the projection numerically', () => {
    // The closed form and the numeric estimate share no code, so this is a real
    // check rather than a restatement. They differ by the ellipsoid correction
    // Web Mercator declines to apply, which is why the tolerance is a per cent
    // and not a rounding step.
    for (const lat of [0, 25, 50, 70]) {
      const closed = webMercator.distortionAt(latLng(10, lat));
      const numeric = numericDistortion(webMercator, latLng(10, lat));
      expect(numeric.scaleParallel / closed.scaleParallel).toBeCloseTo(1, 1);
    }
  });
});

describe('clampToWebMercator', () => {
  it('leaves latitudes inside the domain alone', () => {
    expect(clampToWebMercator(45)).toBe(45);
    expect(clampToWebMercator(-45)).toBe(-45);
  });

  it('clamps to the limit rather than to the pole', () => {
    expect(clampToWebMercator(89)).toBe(WEB_MERCATOR_MAX_LATITUDE);
    expect(clampToWebMercator(-89)).toBe(-WEB_MERCATOR_MAX_LATITUDE);
  });

  it('produces a latitude the projection accepts', () => {
    for (const lat of [-100, -85.1, 0, 85.1, 100]) {
      expect(() => webMercator.forward(latLng(0, clampToWebMercator(lat)))).not.toThrow();
    }
  });
});
