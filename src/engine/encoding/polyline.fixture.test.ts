import { describe, expect, it } from 'vitest';
import fixture from '../../../testdata/encoding/polylines.json' with { type: 'json' };
import { decodePolyline, encodePolyline } from './polyline.js';
import { latLng } from '../geodesy/types.js';

describe('polyline encoding against the shipped fixture', () => {
  it.each(fixture.cases)('encodes $name', ({ path, precision, encoded }) => {
    const points = path.map((position) => latLng(position[0] as number, position[1] as number));
    expect(encodePolyline(points, precision)).toBe(encoded);
  });

  it.each(fixture.cases)('decodes $name back', ({ path, precision, encoded }) => {
    const decoded = decodePolyline(encoded, precision);
    expect(decoded).toHaveLength(path.length);
    const tolerance = 0.5 / 10 ** precision;
    decoded.forEach((point, index) => {
      const position = path[index] as readonly number[];
      const lon = position[0] as number;
      const lat = position[1] as number;
      // Half a unit of the stated precision, which is the most a round trip
      // through a fixed number of decimals can promise.
      expect(Math.abs(point.lon - lon)).toBeLessThanOrEqual(tolerance);
      expect(Math.abs(point.lat - lat)).toBeLessThanOrEqual(tolerance);
    });
  });

  it('covers more than one precision', () => {
    const precisions = new Set(fixture.cases.map((entry) => entry.precision));
    expect(precisions.size).toBeGreaterThan(2);
  });
});
