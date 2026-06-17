import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { INTL1924, WGS84, meridionalArc } from '../geodesy/ellipsoid.js';
import { latLng, samePlace } from '../geodesy/types.js';
import { transverseMercator } from './transverseMercator.js';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const zone = transverseMercator({
  name: 'test',
  lon0: 9,
  k0: 0.9996,
  falseEasting: 500000,
  halfWidthDegrees: 6,
});

describe('transverse mercator round trip', () => {
  it('returns positions across the whole zone to well inside a centimetre', () => {
    const next = rng(202);
    for (let i = 0; i < 400; i += 1) {
      const p = latLng(9 + (next() * 2 - 1) * 6, (next() * 2 - 1) * 80);
      expect(samePlace(zone.inverse(zone.forward(p)), p, 1e-9)).toBe(true);
    }
  });

  it('round-trips the corners of the zone', () => {
    for (const lon of [3, 9, 15]) {
      for (const lat of [-80, -45, 0, 45, 84]) {
        const p = latLng(lon, lat);
        expect(samePlace(zone.inverse(zone.forward(p)), p, 1e-9)).toBe(true);
      }
    }
  });

  it('refuses a position outside the zone', () => {
    expect(() => zone.forward(latLng(40, 45))).toThrow();
    try {
      zone.forward(latLng(40, 45));
    } catch (err) {
      expect(isGeoError(err, 'PROJECTION_DOMAIN')).toBe(true);
    }
  });

  it('refuses non-finite plane coordinates', () => {
    expect(() => zone.inverse({ x: Infinity, y: 0 })).toThrow();
  });
});

describe('transverse mercator geometry', () => {
  it('puts the central meridian at the false easting', () => {
    for (const lat of [-60, -10, 0, 30, 70]) {
      expect(zone.forward(latLng(9, lat)).x).toBeCloseTo(500000, 6);
    }
  });

  it('measures the central meridian as the scaled meridian arc', () => {
    // The meridian arc has a closed form that shares no code with the Krüger
    // series, so this pins the northing against an independent quantity.
    for (const lat of [10, 35, 60, 80]) {
      const expected = 0.9996 * meridionalArc(WGS84, (lat * Math.PI) / 180);
      expect(zone.forward(latLng(9, lat)).y).toBeCloseTo(expected, 3);
    }
  });

  it('is symmetric about the central meridian', () => {
    for (const offset of [0.5, 2, 5]) {
      const east = zone.forward(latLng(9 + offset, 40));
      const west = zone.forward(latLng(9 - offset, 40));
      expect(east.x - 500000).toBeCloseTo(-(west.x - 500000), 6);
      expect(east.y).toBeCloseTo(west.y, 6);
    }
  });

  it('is odd in latitude on the central meridian', () => {
    expect(zone.forward(latLng(9, -40)).y).toBeCloseTo(-zone.forward(latLng(9, 40)).y, 6);
  });

  it('honours a latitude of origin by shifting the northing', () => {
    const shifted = transverseMercator({ lon0: 9, lat0: 45, k0: 1, falseNorthing: 0 });
    expect(shifted.forward(latLng(9, 45)).y).toBeCloseTo(0, 3);
    expect(shifted.forward(latLng(9, 46)).y).toBeGreaterThan(0);
  });

  it('honours a false northing', () => {
    const shifted = transverseMercator({ lon0: 9, k0: 0.9996, falseNorthing: 10_000_000 });
    expect(shifted.forward(latLng(9, 0)).y).toBeCloseTo(10_000_000, 6);
  });
});

describe('transverse mercator distortion', () => {
  it('holds the scale factor exactly on the central meridian', () => {
    for (const lat of [0, 20, 45, 70]) {
      // distortionAt differences the projection numerically, so the tolerance
      // here is the differencing error, not the projection's own accuracy.
      expect(zone.distortionAt(latLng(9, lat)).scaleParallel).toBeCloseTo(0.9996, 7);
    }
  });

  it('is conformal', () => {
    for (const lat of [0, 30, 60]) {
      const d = zone.distortionAt(latLng(11, lat));
      expect(d.scaleMeridian).toBeCloseTo(d.scaleParallel, 10);
      expect(d.maxAngularDistortion).toBe(0);
    }
  });

  it('grows away from the central meridian, passing through unity', () => {
    const scales = [0, 1, 2, 3, 4, 5].map(
      (offset) => zone.distortionAt(latLng(9 + offset, 45)).scaleParallel,
    );
    for (let i = 1; i < scales.length; i += 1) {
      expect(scales[i]!).toBeGreaterThan(scales[i - 1]!);
    }
    // k0 is chosen below one so that scale is true somewhere inside the zone
    // rather than only on the central meridian.
    expect(scales[0]!).toBeLessThan(1);
    expect(scales[scales.length - 1]!).toBeGreaterThan(1);
  });

  it('reports an area scale that is the square of the linear one', () => {
    const d = zone.distortionAt(latLng(12, 50));
    expect(d.areaScale).toBeCloseTo(d.scaleParallel ** 2, 9);
  });
});

describe('other ellipsoids', () => {
  it('projects differently on a different ellipsoid but still round-trips', () => {
    const intl = transverseMercator({
      lon0: 9,
      ellipsoid: INTL1924,
      k0: 0.9996,
      falseEasting: 500000,
    });
    const p = latLng(10.5, 47);
    expect(Math.abs(intl.forward(p).y - zone.forward(p).y)).toBeGreaterThan(1);
    expect(samePlace(intl.inverse(intl.forward(p)), p, 1e-9)).toBe(true);
  });
});
