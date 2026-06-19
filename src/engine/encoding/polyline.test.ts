import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { latLng, type LatLng } from '../geodesy/types.js';
import {
  DEFAULT_POLYLINE_PRECISION,
  decodePolyline,
  encodePolyline,
  encodedValueLength,
  polylineQuantisation,
} from './polyline.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** A wandering track of positions, small steps so the differences stay short. */
function track(seed: number, count: number): LatLng[] {
  const next = lcg(seed);
  const points: LatLng[] = [];
  let lat = (next() - 0.5) * 120;
  let lon = (next() - 0.5) * 340;
  for (let i = 0; i < count; i += 1) {
    lat = Math.max(-89, Math.min(89, lat + (next() - 0.5) * 0.05));
    lon = Math.max(-179, Math.min(179, lon + (next() - 0.5) * 0.05));
    points.push(latLng(lon, lat));
  }
  return points;
}

describe('encodePolyline', () => {
  it('encodes nothing as the empty string', () => {
    expect(encodePolyline([])).toBe('');
  });

  it('produces printable ASCII only', () => {
    const encoded = encodePolyline(track(601, 500));
    for (let i = 0; i < encoded.length; i += 1) {
      const code = encoded.charCodeAt(i);
      expect(code).toBeGreaterThanOrEqual(63);
      expect(code).toBeLessThanOrEqual(126);
    }
  });

  it('costs far less than the positions written out', () => {
    const points = track(602, 1000);
    const asJson = JSON.stringify(points.map((p) => [p.lat, p.lon]));
    expect(encodePolyline(points).length).toBeLessThan(asJson.length / 2);
  });

  it('refuses a coordinate that is not finite', () => {
    try {
      encodePolyline([{ lat: Number.NaN, lon: 0 }]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a precision it cannot represent', () => {
    for (const bad of [-1, 7, 2.5, Number.NaN]) {
      try {
        encodePolyline(track(603, 3), bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('round trips', () => {
  it('recovers every position to within the quantisation', () => {
    for (const precision of [0, 1, 3, 5, 6]) {
      const points = track(611 + precision, 300);
      const back = decodePolyline(encodePolyline(points, precision), precision);
      expect(back).toHaveLength(points.length);
      const tolerance = polylineQuantisation(precision) + 1e-12;
      for (let i = 0; i < points.length; i += 1) {
        expect(Math.abs((back[i] as LatLng).lat - (points[i] as LatLng).lat)).toBeLessThanOrEqual(
          tolerance,
        );
        expect(Math.abs((back[i] as LatLng).lon - (points[i] as LatLng).lon)).toBeLessThanOrEqual(
          tolerance,
        );
      }
    }
  });

  it('does not let the error grow along the line', () => {
    // Rounding each coordinate rather than each difference is what buys this.
    // A codec that rounded differences would drift, and the drift would be
    // largest at the end.
    const points = track(621, 5000);
    const back = decodePolyline(encodePolyline(points), DEFAULT_POLYLINE_PRECISION);
    const tolerance = polylineQuantisation();
    const errorAt = (i: number): number =>
      Math.max(
        Math.abs((back[i] as LatLng).lat - (points[i] as LatLng).lat),
        Math.abs((back[i] as LatLng).lon - (points[i] as LatLng).lon),
      );
    expect(errorAt(points.length - 1)).toBeLessThanOrEqual(tolerance + 1e-12);
    expect(errorAt(0)).toBeLessThanOrEqual(tolerance + 1e-12);
  });

  it('is exact for coordinates already on the grid', () => {
    const points = [latLng(0, 0), latLng(1.5, 2.25), latLng(-3.125, 4.5)];
    const back = decodePolyline(encodePolyline(points, 6), 6);
    for (let i = 0; i < points.length; i += 1) {
      expect((back[i] as LatLng).lat).toBeCloseTo((points[i] as LatLng).lat, 9);
      expect((back[i] as LatLng).lon).toBeCloseTo((points[i] as LatLng).lon, 9);
    }
  });

  it('survives the extreme corners of the earth', () => {
    // latLng folds longitude into the half-open range, so the east edge of the
    // world arrives here as -180. The codec has to carry whatever it is given,
    // and the round trip is against the constructed positions rather than the
    // literals that built them.
    const corners = [latLng(-180, -90), latLng(180, 90), latLng(0, 0), latLng(179.99, 90)];
    const back = decodePolyline(encodePolyline(corners), DEFAULT_POLYLINE_PRECISION);
    expect(back).toHaveLength(4);
    for (let i = 0; i < corners.length; i += 1) {
      expect((back[i] as LatLng).lat).toBeCloseTo((corners[i] as LatLng).lat, 4);
      expect((back[i] as LatLng).lon).toBeCloseTo((corners[i] as LatLng).lon, 4);
    }
    expect((corners[1] as LatLng).lon).toBe(-180);
  });

  it('folds a longitude that rounding pushes onto the antimeridian', () => {
    // 179.999999 rounds to exactly 180 at five places, and the position
    // constructor puts 180 at the west edge of the half-open range. A caller
    // encoding right up against the antimeridian gets the position back on the
    // other side of it, which is the same place and a different number.
    const back = decodePolyline(encodePolyline([latLng(179.999999, 10)], 5), 5);
    expect((back[0] as LatLng).lon).toBe(-180);
  });

  it('handles a single position', () => {
    const back = decodePolyline(encodePolyline([latLng(13.4, 52.5)]));
    expect(back).toHaveLength(1);
    expect((back[0] as LatLng).lat).toBeCloseTo(52.5, 6);
  });

  it('handles a line that never moves', () => {
    const still = Array.from({ length: 40 }, () => latLng(9, 45));
    const back = decodePolyline(encodePolyline(still));
    expect(back).toHaveLength(40);
    // Every difference after the first is zero, so the tail costs two
    // characters per position and nothing more.
    expect(encodePolyline(still).length).toBeLessThan(30 + 2 * 40);
  });
});

describe('decodePolyline', () => {
  it('decodes the empty string to nothing', () => {
    expect(decodePolyline('')).toHaveLength(0);
  });

  it('refuses a character outside the alphabet', () => {
    try {
      decodePolyline('abc def');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a string that ends mid-value', () => {
    // A single group with the continuation bit set and nothing following it.
    try {
      decodePolyline('_');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a latitude with no longitude', () => {
    const oneValue = encodePolyline([latLng(0, 10)]).slice(0, 1);
    try {
      decodePolyline(oneValue);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a string decoded at the wrong precision', () => {
    // Written at six places, read at five: every value comes back ten times too
    // large, which puts the first position off the earth.
    const encoded = encodePolyline([latLng(120.5, 45.25)], 6);
    try {
      decodePolyline(encoded, 5);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      expect((error as { detail: { precision: number } }).detail.precision).toBe(5);
    }
  });

  it('accepts a string decoded at the precision it was written with', () => {
    const encoded = encodePolyline([latLng(120.5, 45.25)], 6);
    expect((decodePolyline(encoded, 6)[0] as LatLng).lon).toBeCloseTo(120.5, 6);
  });
});

describe('polylineQuantisation', () => {
  it('is half a unit of the last place kept', () => {
    expect(polylineQuantisation(5)).toBeCloseTo(0.000005, 12);
    expect(polylineQuantisation(0)).toBeCloseTo(0.5, 12);
    expect(polylineQuantisation(6)).toBeCloseTo(0.0000005, 14);
  });

  it('bounds the observed error', () => {
    for (const precision of [1, 4, 6]) {
      const points = track(631, 200);
      const back = decodePolyline(encodePolyline(points, precision), precision);
      let worst = 0;
      for (let i = 0; i < points.length; i += 1) {
        worst = Math.max(
          worst,
          Math.abs((back[i] as LatLng).lat - (points[i] as LatLng).lat),
          Math.abs((back[i] as LatLng).lon - (points[i] as LatLng).lon),
        );
      }
      expect(worst).toBeLessThanOrEqual(polylineQuantisation(precision) + 1e-12);
    }
  });
});

describe('encodedValueLength', () => {
  it('counts one group for a small value', () => {
    expect(encodedValueLength(0)).toBe(1);
    expect(encodedValueLength(15)).toBe(1);
    expect(encodedValueLength(-15)).toBe(1);
  });

  it('grows five bits at a time', () => {
    expect(encodedValueLength(16)).toBe(2);
    expect(encodedValueLength(512)).toBe(3);
    expect(encodedValueLength(20000)).toBe(4);
  });

  it('agrees with what the encoder emits', () => {
    const next = lcg(641);
    for (let i = 0; i < 400; i += 1) {
      const value = Math.round((next() - 0.5) * 2000000);
      const points = [latLng(0, 0), latLng(0, value / 1e5)];
      // The first position costs one character for each of its two zeroes; the
      // rest is the latitude difference and a single-character zero longitude.
      const encoded = encodePolyline(points);
      expect(encoded.length).toBe(2 + encodedValueLength(value) + 1);
    }
  });
});
