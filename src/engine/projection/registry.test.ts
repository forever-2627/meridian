import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { latLng, samePlace } from '../geodesy/types.js';
import {
  canonicalProjectionName,
  knownProjectionNames,
  plateCarree,
  projectionAliases,
  projectionByName,
  registerProjection,
} from './registry.js';
import { webMercator } from './webMercator.js';

describe('canonicalProjectionName', () => {
  it('trims, upper-cases and collapses whitespace', () => {
    expect(canonicalProjectionName('  epsg:3857 ')).toBe('EPSG:3857');
    expect(canonicalProjectionName('web mercator')).toBe('EPSG:3857');
  });

  it('resolves every alias to a name the registry holds', () => {
    for (const [alias, canonical] of Object.entries(projectionAliases())) {
      expect(canonicalProjectionName(alias)).toBe(canonical);
      expect(knownProjectionNames()).toContain(canonical);
    }
  });

  it('leaves an unknown name alone rather than guessing', () => {
    expect(canonicalProjectionName('EPSG:9999')).toBe('EPSG:9999');
  });
});

describe('projectionByName', () => {
  it('resolves every name it advertises', () => {
    for (const name of knownProjectionNames()) {
      expect(projectionByName(name).name).toBeTruthy();
    }
  });

  it('returns the same instance for the same name', () => {
    expect(projectionByName('EPSG:2154')).toBe(projectionByName('epsg:2154'));
  });

  it('resolves aliases to the same instance as the canonical name', () => {
    expect(projectionByName('web-mercator')).toBe(projectionByName('EPSG:3857'));
    expect(projectionByName('WGS84')).toBe(projectionByName('EPSG:4326'));
  });

  it('returns the shared web mercator singleton', () => {
    expect(projectionByName('EPSG:3857')).toBe(webMercator);
  });

  it('refuses an unknown name with UNKNOWN_PROJECTION', () => {
    expect(() => projectionByName('EPSG:9999')).toThrow();
    try {
      projectionByName('EPSG:9999');
    } catch (err) {
      expect(isGeoError(err, 'UNKNOWN_PROJECTION')).toBe(true);
    }
  });

  it('lists what it does know when it refuses', () => {
    try {
      projectionByName('nonsense');
      expect.unreachable();
    } catch (err) {
      expect(isGeoError(err)).toBe(true);
      const known = (err as { detail: { known: string[] } }).detail.known;
      expect(known).toContain('EPSG:3857');
    }
  });
});

describe('every registered projection', () => {
  it('round-trips a position inside its own domain', () => {
    for (const name of knownProjectionNames()) {
      const projection = projectionByName(name);
      const centre = latLng(
        (projection.domain.west + projection.domain.east) / 2,
        (projection.domain.south + projection.domain.north) / 2,
      );
      const back = projection.inverse(projection.forward(centre));
      expect(samePlace(back, centre, 1e-6)).toBe(true);
    }
  });

  it('reports a positive area scale inside its domain', () => {
    for (const name of knownProjectionNames()) {
      const projection = projectionByName(name);
      const centre = latLng(
        (projection.domain.west + projection.domain.east) / 2,
        (projection.domain.south + projection.domain.north) / 2,
      );
      const d = projection.distortionAt(centre);
      expect(d.areaScale).toBeGreaterThan(0);
      expect(Number.isFinite(d.scaleMeridian)).toBe(true);
      expect(Number.isFinite(d.scaleParallel)).toBe(true);
    }
  });

  it('refuses non-finite plane coordinates', () => {
    for (const name of knownProjectionNames()) {
      expect(() => projectionByName(name).inverse({ x: Number.NaN, y: 0 })).toThrow();
    }
  });

  it('names itself with its canonical name where it has one', () => {
    for (const name of knownProjectionNames()) {
      const projection = projectionByName(name);
      if (name === 'EPSG:900913') continue; // a legacy alias of 3857
      expect(projection.name).toBe(name);
    }
  });
});

describe('plate carree', () => {
  it('uses degrees directly as plane coordinates', () => {
    expect(plateCarree.forward(latLng(12, -34))).toEqual({ x: 12, y: -34 });
  });

  it('round-trips the poles, which most projections cannot', () => {
    for (const lat of [90, -90]) {
      expect(plateCarree.inverse(plateCarree.forward({ lon: 0, lat })).lat).toBe(lat);
    }
  });

  it('is neither conformal nor equal-area away from the equator', () => {
    const d = plateCarree.distortionAt(latLng(0, 60));
    expect(d.scaleMeridian).not.toBeCloseTo(d.scaleParallel, 3);
    expect(d.areaScale).not.toBeCloseTo(1, 3);
    expect(d.maxAngularDistortion).toBeGreaterThan(0);
  });

  it('is true at the equator', () => {
    const d = plateCarree.distortionAt(latLng(0, 0));
    expect(d.scaleParallel).toBeCloseTo(1, 12);
    expect(d.areaScale).toBeCloseTo(1, 12);
    expect(d.maxAngularDistortion).toBeCloseTo(0, 9);
  });
});

describe('registerProjection', () => {
  it('adds a projection resolvable by name, and by alias case', () => {
    registerProjection('TEST:LOCAL', () => plateCarree);
    expect(projectionByName('test:local')).toBe(plateCarree);
    expect(knownProjectionNames()).toContain('TEST:LOCAL');
  });

  it('replaces a previous registration rather than keeping a stale instance', () => {
    registerProjection('TEST:SWAP', () => plateCarree);
    expect(projectionByName('TEST:SWAP')).toBe(plateCarree);
    registerProjection('TEST:SWAP', () => webMercator);
    expect(projectionByName('TEST:SWAP')).toBe(webMercator);
  });
});
