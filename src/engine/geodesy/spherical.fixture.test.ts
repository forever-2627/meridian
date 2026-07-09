import { describe, expect, it } from 'vitest';
import fixture from '../../../testdata/geodesy/spherical.json' with { type: 'json' };
import { distance, finalBearing, initialBearing, interpolate, midpoint } from './spherical.js';
import { latLng, type LatLng } from './types.js';

interface Place {
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
}

const PLACES = new Map<string, LatLng>(
  (fixture.places as readonly Place[]).map((place) => [place.name, latLng(place.lon, place.lat)]),
);

function place(name: string): LatLng {
  const found = PLACES.get(name);
  if (found === undefined) throw new Error(`the fixture has no place called ${name}`);
  return found;
}

const RADIUS = fixture.radiusMetres;

describe('spherical geodesy against the shipped fixture', () => {
  it('covers every pair of places', () => {
    const expected = (PLACES.size * (PLACES.size - 1)) / 2;
    expect(fixture.cases).toHaveLength(expected);
    expect(PLACES.size).toBeGreaterThan(5);
  });

  it.each(fixture.cases)('measures $from to $to', (entry) => {
    const from = place(entry.from);
    const to = place(entry.to);
    // A millimetre over distances of thousands of kilometres. The fixture
    // recovers the arc from the chord and the engine sums a haversine, so the
    // two lose precision in different places and agreeing this closely is not
    // a shared rounding.
    expect(distance(from, to, RADIUS)).toBeCloseTo(entry.metres, 3);
  });

  it.each(fixture.cases)('bears $from to $to', (entry) => {
    const from = place(entry.from);
    const to = place(entry.to);
    expect(initialBearing(from, to)).toBeCloseTo(entry.initialBearing, 5);
  });

  it.each(fixture.cases)('arrives at $to from $from', (entry) => {
    // The fixture holds the initial bearing of the journey back, which points
    // the opposite way to the bearing the journey out arrives on.
    const opposite = (finalBearing(place(entry.from), place(entry.to)) + 180) % 360;
    expect(opposite).toBeCloseTo(entry.reverseInitialBearing, 5);
  });

  it.each(fixture.cases)('halves $from to $to', (entry) => {
    const half = midpoint(place(entry.from), place(entry.to));
    expect(half.lon).toBeCloseTo(entry.midpoint.lon, 9);
    expect(half.lat).toBeCloseTo(entry.midpoint.lat, 9);
  });

  it.each(fixture.cases)('quarters $from to $to', (entry) => {
    const quarter = interpolate(place(entry.from), place(entry.to), 0.25, RADIUS);
    expect(quarter.lon).toBeCloseTo(entry.quarter.lon, 9);
    expect(quarter.lat).toBeCloseTo(entry.quarter.lat, 9);
  });
});
