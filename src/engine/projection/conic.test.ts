import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { toRadians } from '../core/units.js';
import { WGS84, authalicRadius } from '../geodesy/ellipsoid.js';
import { latLng, samePlace } from '../geodesy/types.js';
import { albersEqualArea, authalicQ } from './albersEqualArea.js';
import { lambertConformalConic } from './lambertConformalConic.js';
import { numericDistortion } from './types.js';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const lcc = lambertConformalConic({ lat1: 33, lat2: 45, lon0: -96, lat0: 39 });
const aea = albersEqualArea({ lat1: 29.5, lat2: 45.5, lon0: -96, lat0: 37.5 });

describe('lambert conformal conic', () => {
  it('round-trips positions across the cone', () => {
    const next = rng(303);
    for (let i = 0; i < 400; i += 1) {
      const p = latLng(-96 + (next() * 2 - 1) * 60, next() * 150 - 60);
      expect(samePlace(lcc.inverse(lcc.forward(p)), p, 1e-8)).toBe(true);
    }
  });

  it('puts the origin at the false origin', () => {
    const p = lcc.forward(latLng(-96, 39));
    expect(p.x).toBeCloseTo(0, 6);
    expect(p.y).toBeCloseTo(0, 6);
  });

  it('is symmetric about the central meridian', () => {
    for (const offset of [1, 10, 25]) {
      const east = lcc.forward(latLng(-96 + offset, 40));
      const west = lcc.forward(latLng(-96 - offset, 40));
      expect(east.x).toBeCloseTo(-west.x, 6);
      expect(east.y).toBeCloseTo(west.y, 6);
    }
  });

  it('holds scale at exactly one on both standard parallels', () => {
    // This is the defining property of the two-parallel form, and it is the
    // reason the parallels are chosen where they are.
    expect(lcc.distortionAt(latLng(-96, 33)).scaleParallel).toBeCloseTo(1, 10);
    expect(lcc.distortionAt(latLng(-96, 45)).scaleParallel).toBeCloseTo(1, 10);
  });

  it('is conformal, so the two scale factors agree everywhere', () => {
    for (const lat of [20, 33, 39, 45, 60]) {
      const d = lcc.distortionAt(latLng(-96, lat));
      expect(d.scaleMeridian).toBeCloseTo(d.scaleParallel, 12);
      expect(d.maxAngularDistortion).toBe(0);
    }
  });

  it('agrees with differencing the projection numerically', () => {
    // The closed form and the numeric estimate share no code.
    for (const lat of [25, 39, 50]) {
      const closed = lcc.distortionAt(latLng(-90, lat));
      const numeric = numericDistortion(lcc, latLng(-90, lat));
      expect(numeric.scaleParallel).toBeCloseTo(closed.scaleParallel, 5);
      expect(numeric.areaScale).toBeCloseTo(closed.areaScale, 4);
    }
  });

  it('dips below one between the parallels and rises above outside them', () => {
    expect(lcc.distortionAt(latLng(-96, 39)).scaleParallel).toBeLessThan(1);
    expect(lcc.distortionAt(latLng(-96, 25)).scaleParallel).toBeGreaterThan(1);
    expect(lcc.distortionAt(latLng(-96, 55)).scaleParallel).toBeGreaterThan(1);
  });

  it('handles the tangent case, where the two parallels coincide', () => {
    const tangent = lambertConformalConic({ lat1: 40, lat2: 40, lon0: 0 });
    expect(tangent.distortionAt(latLng(0, 40)).scaleParallel).toBeCloseTo(1, 10);
    const p = latLng(5, 45);
    expect(samePlace(tangent.inverse(tangent.forward(p)), p, 1e-8)).toBe(true);
  });

  it('refuses parallels that are equal and opposite', () => {
    expect(() => lambertConformalConic({ lat1: 30, lat2: -30, lon0: 0 })).toThrow();
    try {
      lambertConformalConic({ lat1: 30, lat2: -30, lon0: 0 });
    } catch (err) {
      expect(isGeoError(err, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a standard parallel outside the globe', () => {
    expect(() => lambertConformalConic({ lat1: 100, lon0: 0 })).toThrow();
  });

  it('refuses the pole the cone opens away from', () => {
    expect(() => lcc.forward(latLng(0, -90))).toThrow();
    try {
      lcc.forward(latLng(0, -90));
    } catch (err) {
      expect(isGeoError(err, 'PROJECTION_DOMAIN')).toBe(true);
    }
  });

  it('projects the pole the cone wraps, which is at finite radius', () => {
    expect(() => lcc.forward(latLng(0, 90))).not.toThrow();
  });

  it('refuses non-finite plane coordinates', () => {
    expect(() => lcc.inverse({ x: Number.NaN, y: 0 })).toThrow();
  });
});

describe('albers equal area', () => {
  it('round-trips positions across the cone', () => {
    const next = rng(404);
    for (let i = 0; i < 400; i += 1) {
      const p = latLng(-96 + (next() * 2 - 1) * 60, next() * 150 - 60);
      expect(samePlace(aea.inverse(aea.forward(p)), p, 1e-7)).toBe(true);
    }
  });

  it('round-trips both poles', () => {
    for (const lat of [90, -90]) {
      const back = aea.inverse(aea.forward(latLng(0, lat)));
      expect(back.lat).toBeCloseTo(lat, 6);
    }
  });

  it('puts the origin at the false origin', () => {
    const p = aea.forward(latLng(-96, 37.5));
    expect(p.x).toBeCloseTo(0, 6);
    expect(p.y).toBeCloseTo(0, 6);
  });

  it('reports an area scale of exactly one everywhere', () => {
    for (const lat of [-80, -20, 0, 29.5, 45.5, 70, 88]) {
      expect(aea.distortionAt(latLng(-96, lat)).areaScale).toBe(1);
    }
  });

  it('holds scale at one on both standard parallels', () => {
    expect(aea.distortionAt(latLng(-96, 29.5)).scaleParallel).toBeCloseTo(1, 9);
    expect(aea.distortionAt(latLng(-96, 45.5)).scaleParallel).toBeCloseTo(1, 9);
  });

  it('makes the meridian scale the exact reciprocal of the parallel scale', () => {
    // This reciprocity is *why* the area scale is one; asserting it separately
    // means the area claim is not simply the constant 1 being returned.
    for (const lat of [10, 35, 60]) {
      const d = aea.distortionAt(latLng(-96, lat));
      expect(d.scaleMeridian * d.scaleParallel).toBeCloseTo(1, 12);
    }
  });

  it('preserves the area of a projected quadrilateral', () => {
    // The true area of a lat/lon quadrilateral on the ellipsoid follows from the
    // authalic quantity q; the projected area is the shoelace of four plane
    // points. Neither computation uses the other, so agreement is real evidence.
    const e = Math.sqrt(WGS84.e2);
    for (const [south, north, west, east] of [
      [20, 30, -110, -100],
      [35, 50, -120, -90],
      [-40, -10, -100, -80],
    ] as const) {
      const trueArea =
        ((WGS84.a * WGS84.a) / 2) *
        (authalicQ(toRadians(north), e) - authalicQ(toRadians(south), e)) *
        toRadians(east - west);
      const corners = [
        aea.forward(latLng(west, south)),
        aea.forward(latLng(east, south)),
        aea.forward(latLng(east, north)),
        aea.forward(latLng(west, north)),
      ];
      // The projected edges along the parallels are arcs rather than chords, so
      // densify before taking the shoelace.
      const dense: Array<{ x: number; y: number }> = [];
      const steps = 400;
      for (let i = 0; i <= steps; i += 1) {
        dense.push(aea.forward(latLng(west + ((east - west) * i) / steps, south)));
      }
      for (let i = 0; i <= steps; i += 1) {
        dense.push(aea.forward(latLng(east - ((east - west) * i) / steps, north)));
      }
      let twiceArea = 0;
      for (let i = 0; i < dense.length; i += 1) {
        const p = dense[i]!;
        const q = dense[(i + 1) % dense.length]!;
        twiceArea += p.x * q.y - q.x * p.y;
      }
      const projectedArea = Math.abs(twiceArea) / 2;
      expect(corners.length).toBe(4);
      expect(projectedArea / trueArea).toBeCloseTo(1, 5);
    }
  });

  it('deforms angles away from the standard parallels, as an equal-area map must', () => {
    expect(aea.distortionAt(latLng(-96, 37.5)).maxAngularDistortion).toBeGreaterThan(0);
    expect(aea.distortionAt(latLng(-96, 80)).maxAngularDistortion).toBeGreaterThan(1);
  });

  it('refuses parallels that are equal and opposite', () => {
    expect(() => albersEqualArea({ lat1: 45, lat2: -45, lon0: 0 })).toThrow();
  });

  it('handles the tangent case', () => {
    const tangent = albersEqualArea({ lat1: 40, lat2: 40, lon0: 0 });
    expect(tangent.distortionAt(latLng(0, 40)).scaleParallel).toBeCloseTo(1, 8);
  });

  it('refuses non-finite plane coordinates', () => {
    expect(() => aea.inverse({ x: 0, y: Infinity })).toThrow();
  });
});

describe('authalicQ', () => {
  it('is zero at the equator and odd about it', () => {
    const e = Math.sqrt(WGS84.e2);
    expect(authalicQ(0, e)).toBeCloseTo(0, 15);
    for (const lat of [15, 45, 80]) {
      expect(authalicQ(toRadians(-lat), e)).toBeCloseTo(-authalicQ(toRadians(lat), e), 12);
    }
  });

  it('reduces to twice the sine on a sphere', () => {
    for (const lat of [0, 30, 60, 90]) {
      expect(authalicQ(toRadians(lat), 0)).toBeCloseTo(2 * Math.sin(toRadians(lat)), 15);
    }
  });

  it('gives the ellipsoid its known surface area at the pole', () => {
    // Total surface area is 2 * pi * a^2 * qPole, and it must match the sphere
    // of the authalic radius, which is derived by an entirely different route.
    const e = Math.sqrt(WGS84.e2);
    const fromQ = 2 * Math.PI * WGS84.a * WGS84.a * authalicQ(Math.PI / 2, e);
    const fromRadius = 4 * Math.PI * authalicRadius(WGS84) ** 2;
    expect(fromQ / fromRadius).toBeCloseTo(1, 12);
  });

  it('increases monotonically with latitude', () => {
    const e = Math.sqrt(WGS84.e2);
    let previous = -Infinity;
    for (let lat = -90; lat <= 90; lat += 5) {
      const q = authalicQ(toRadians(lat), e);
      expect(q).toBeGreaterThan(previous);
      previous = q;
    }
  });
});
