import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { latLng, samePlace } from '../geodesy/types.js';
import {
  UTM_MAX_LATITUDE,
  UTM_MIN_LATITUDE,
  formatZone,
  fromUtm,
  latitudeBand,
  toUtm,
  utmProjection,
  utmZone,
  zoneCentralMeridian,
} from './utm.js';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('zoneCentralMeridian', () => {
  it('places zone 1 at 177 west and zone 60 at 177 east', () => {
    expect(zoneCentralMeridian(1)).toBe(-177);
    expect(zoneCentralMeridian(60)).toBe(177);
  });

  it('steps six degrees per zone', () => {
    for (let z = 2; z <= 60; z += 1) {
      expect(zoneCentralMeridian(z) - zoneCentralMeridian(z - 1)).toBe(6);
    }
  });

  it('refuses a zone number outside 1 to 60', () => {
    expect(() => zoneCentralMeridian(0)).toThrow();
    expect(() => zoneCentralMeridian(61)).toThrow();
    expect(() => zoneCentralMeridian(3.5)).toThrow();
  });
});

describe('utmZone, ordinary rule', () => {
  it('assigns the zone the plain formula gives', () => {
    expect(utmZone(latLng(-177, 0)).number).toBe(1);
    expect(utmZone(latLng(0, 0)).number).toBe(31);
    expect(utmZone(latLng(-75, 40)).number).toBe(18);
    expect(utmZone(latLng(139, 35)).number).toBe(54);
  });

  it('puts the central meridian of the chosen zone near the position', () => {
    const next = rng(55);
    for (let i = 0; i < 200; i += 1) {
      const p = latLng(next() * 360 - 180, next() * 100 - 40);
      if (p.lat < UTM_MIN_LATITUDE || p.lat > UTM_MAX_LATITUDE) continue;
      const zone = utmZone(p);
      // Ten degrees allows for the widened exception zones.
      expect(Math.abs(p.lon - zoneCentralMeridian(zone.number))).toBeLessThan(10);
    }
  });

  it('reports the hemisphere', () => {
    expect(utmZone(latLng(10, 5)).north).toBe(true);
    expect(utmZone(latLng(10, -5)).north).toBe(false);
    expect(utmZone(latLng(10, 0)).north).toBe(true);
  });

  it('refuses a latitude outside the covered band', () => {
    expect(() => utmZone(latLng(0, 85))).toThrow();
    try {
      utmZone(latLng(0, -81));
    } catch (err) {
      expect(isGeoError(err, 'PROJECTION_DOMAIN')).toBe(true);
    }
  });
});

describe('utmZone, south-west Norway', () => {
  it('widens zone 32 westward over the exception region', () => {
    // Without the exception this longitude would fall in zone 31.
    expect(utmZone(latLng(4, 60)).number).toBe(32);
    expect(utmZone(latLng(5.3, 60.4)).number).toBe(32);
  });

  it('leaves the same longitude in zone 31 below the exception band', () => {
    expect(utmZone(latLng(4, 55)).number).toBe(31);
  });

  it('leaves the same longitude in zone 31 above the exception band', () => {
    expect(utmZone(latLng(4, 65)).number).toBe(31);
  });

  it('is bounded exactly by 56N and 64N', () => {
    expect(utmZone(latLng(4, 56)).number).toBe(32);
    expect(utmZone(latLng(4, 63.999)).number).toBe(32);
    expect(utmZone(latLng(4, 64)).number).toBe(31);
  });
});

describe('utmZone, Svalbard', () => {
  it('uses twelve degree zones, so the even zones are absent', () => {
    for (let lon = 0; lon < 42; lon += 0.5) {
      const number = utmZone(latLng(lon, 78)).number;
      expect([31, 33, 35, 37]).toContain(number);
    }
  });

  it('assigns each of the four wide zones its documented span', () => {
    expect(utmZone(latLng(3, 78)).number).toBe(31);
    expect(utmZone(latLng(15, 78)).number).toBe(33);
    expect(utmZone(latLng(25, 78)).number).toBe(35);
    expect(utmZone(latLng(38, 78)).number).toBe(37);
  });

  it('applies only from 72N upward', () => {
    expect(utmZone(latLng(15, 71)).number).toBe(33);
    expect(utmZone(latLng(11, 71)).number).toBe(32);
    expect(utmZone(latLng(11, 73)).number).toBe(33);
  });
});

describe('latitudeBand', () => {
  it('never uses I or O, which look like digits', () => {
    for (let lat = -80; lat <= 84; lat += 0.5) {
      expect(latitudeBand(latLng(0, lat))).not.toBe('I');
      expect(latitudeBand(latLng(0, lat))).not.toBe('O');
    }
  });

  it('starts at C in the far south and ends at X in the far north', () => {
    expect(latitudeBand(latLng(0, -80))).toBe('C');
    expect(latitudeBand(latLng(0, 84))).toBe('X');
  });

  it('makes band X twelve degrees tall rather than eight', () => {
    expect(latitudeBand(latLng(0, 72))).toBe('X');
    expect(latitudeBand(latLng(0, 83.9))).toBe('X');
    expect(latitudeBand(latLng(0, 71.9))).toBe('W');
  });

  it('advances monotonically with latitude', () => {
    const order = 'CDEFGHJKLMNPQRSTUVWX';
    let previous = -1;
    for (let lat = -80; lat <= 84; lat += 1) {
      const index = order.indexOf(latitudeBand(latLng(0, lat)));
      expect(index).toBeGreaterThanOrEqual(previous);
      previous = index;
    }
  });
});

describe('toUtm and fromUtm', () => {
  it('round-trips positions across the covered world', () => {
    const next = rng(66);
    let checked = 0;
    for (let i = 0; i < 400; i += 1) {
      const p = latLng(next() * 360 - 180, next() * 164 - 80);
      const back = fromUtm(toUtm(p));
      expect(samePlace(back, p, 1e-8)).toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(300);
  });

  it('puts a point on its zone central meridian at 500000 east', () => {
    for (const zoneNumber of [1, 18, 31, 60]) {
      const p = latLng(zoneCentralMeridian(zoneNumber), 20);
      expect(toUtm(p).easting).toBeCloseTo(500000, 4);
    }
  });

  it('offsets southern northings by ten million metres', () => {
    const north = toUtm(latLng(9, 1));
    const south = toUtm(latLng(9, -1));
    expect(north.northing).toBeGreaterThan(0);
    expect(south.northing).toBeGreaterThan(9_800_000);
    expect(south.northing).toBeLessThan(10_000_000);
  });

  it('keeps eastings inside the conventional range for in-zone positions', () => {
    const next = rng(77);
    for (let i = 0; i < 150; i += 1) {
      const lat = next() * 140 - 70;
      const zoneNumber = 1 + Math.floor(next() * 60);
      const lon = zoneCentralMeridian(zoneNumber) + (next() * 2 - 1) * 3;
      const coordinate = toUtm(latLng(lon, lat));
      expect(coordinate.easting).toBeGreaterThan(100_000);
      expect(coordinate.easting).toBeLessThan(900_000);
    }
  });

  it('reports the band alongside the zone', () => {
    const coordinate = toUtm(latLng(9, 47));
    expect(coordinate.band).toBe(latitudeBand(latLng(9, 47)));
    expect(formatZone(coordinate.zone)).toBe('32N');
  });

  it('round-trips a position inside the Norway exception through zone 32', () => {
    const p = latLng(4.5, 60.5);
    const coordinate = toUtm(p);
    expect(coordinate.zone.number).toBe(32);
    expect(samePlace(fromUtm(coordinate), p, 1e-8)).toBe(true);
  });

  it('round-trips a Svalbard position through its wide zone', () => {
    const p = latLng(20, 78);
    const coordinate = toUtm(p);
    expect(coordinate.zone.number).toBe(33);
    expect(samePlace(fromUtm(coordinate), p, 1e-8)).toBe(true);
  });
});

describe('utmProjection', () => {
  it('returns the same instance for the same zone', () => {
    expect(utmProjection({ number: 33, north: true })).toBe(
      utmProjection({ number: 33, north: true }),
    );
  });

  it('separates the hemispheres', () => {
    expect(utmProjection({ number: 33, north: true })).not.toBe(
      utmProjection({ number: 33, north: false }),
    );
  });

  it('names itself after the zone', () => {
    expect(utmProjection({ number: 33, north: true }).name).toBe('UTM33N');
    expect(utmProjection({ number: 7, north: false }).name).toBe('UTM7S');
  });
});
