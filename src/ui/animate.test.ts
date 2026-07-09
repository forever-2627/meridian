import { describe, expect, it } from 'vitest';
import { latLng } from '../engine/geodesy/types.js';
import { Viewport } from '../engine/viewport/camera.js';
import {
  betweenPositions,
  betweenViewports,
  easeInOut,
  linear,
  lookingAt,
  planFlight,
  shortestTurn,
  suggestedDuration,
} from './animate.js';

function view(lon: number, lat: number, zoom: number, bearing = 0): Viewport {
  return new Viewport({ centre: latLng(lon, lat), zoom, bearing, width: 800, height: 600 });
}

describe('easing', () => {
  it('starts at nought and ends at one', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(linear(0)).toBe(0);
    expect(linear(1)).toBe(1);
  });

  it('is symmetric about the middle', () => {
    for (const t of [0.1, 0.25, 0.4]) {
      expect(easeInOut(t) + easeInOut(1 - t)).toBeCloseTo(1, 12);
    }
  });

  it('moves more slowly at the ends than in the middle', () => {
    expect(easeInOut(0.05)).toBeLessThan(0.05);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 12);
    expect(easeInOut(0.95)).toBeGreaterThan(0.95);
  });

  it('clamps rather than overshooting', () => {
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(2)).toBe(1);
    expect(linear(-1)).toBe(0);
    expect(linear(2)).toBe(1);
  });
});

describe('shortestTurn', () => {
  it('takes the shorter way round', () => {
    expect(shortestTurn(10, 350)).toBeCloseTo(-20, 9);
    expect(shortestTurn(350, 10)).toBeCloseTo(20, 9);
    expect(shortestTurn(0, 90)).toBeCloseTo(90, 9);
  });

  it('turns one way for opposite bearings, and always the same way', () => {
    // A camera that picked its own direction for a half turn would spin back
    // the other way on the next frame.
    expect(shortestTurn(0, 180)).toBe(180);
    expect(shortestTurn(90, 270)).toBe(180);
  });

  it('does not turn at all when there is nowhere to turn to', () => {
    expect(shortestTurn(42, 42)).toBe(0);
  });
});

describe('betweenPositions', () => {
  it('lands on each end', () => {
    const from = latLng(-3, 55);
    const to = latLng(9, 45);
    expect(betweenPositions(from, to, 0, 6).lon).toBeCloseTo(-3, 6);
    expect(betweenPositions(from, to, 1, 6).lat).toBeCloseTo(45, 6);
  });

  it('crosses the antimeridian rather than the whole world', () => {
    // Interpolating longitude directly sends a flight from Tokyo to San
    // Francisco back across Asia and Europe.
    const halfway = betweenPositions(latLng(170, 0), latLng(-170, 0), 0.5, 4);
    expect(Math.abs(halfway.lon)).toBeGreaterThan(179);
  });
});

describe('betweenViewports', () => {
  const from = view(-0.13, 51.5, 4, 10);
  const to = view(139.69, 35.69, 12, 350);

  it('lands on each end', () => {
    expect(betweenViewports(from, to, 0).zoom).toBeCloseTo(4, 9);
    expect(betweenViewports(from, to, 1).zoom).toBeCloseTo(12, 9);
    expect(betweenViewports(from, to, 1).centre.lat).toBeCloseTo(35.69, 6);
  });

  it('spends as long crossing each zoom level', () => {
    // Zoom is already logarithmic, so an even step through it is an even step
    // through the doublings.
    expect(betweenViewports(from, to, 0.25).zoom).toBeCloseTo(6, 9);
    expect(betweenViewports(from, to, 0.5).zoom).toBeCloseTo(8, 9);
  });

  it('turns the short way', () => {
    expect(betweenViewports(from, to, 0.5).bearing).toBeCloseTo(0, 6);
  });

  it('takes its size from the end it is going to', () => {
    const bigger = view(0, 0, 4).with({ width: 1600, height: 400 });
    expect(betweenViewports(from, bigger, 0.5).width).toBe(1600);
  });

  it('clamps a fraction outside the flight', () => {
    expect(betweenViewports(from, to, -1).zoom).toBeCloseTo(4, 9);
    expect(betweenViewports(from, to, 5).zoom).toBeCloseTo(12, 9);
  });
});

describe('planFlight', () => {
  const from = view(-0.13, 51.5, 4);
  const to = view(2.35, 48.86, 10);

  it('is at the start at nought and the end at the duration', () => {
    const flight = planFlight(from, to, { durationMs: 500 });
    expect(flight.at(0).zoom).toBeCloseTo(4, 9);
    expect(flight.at(500).zoom).toBeCloseTo(10, 9);
    expect(flight.done(499)).toBe(false);
    expect(flight.done(500)).toBe(true);
  });

  it('goes straight there when it is given no time', () => {
    // The answer to "go there now". Refusing it would make every caller
    // special-case the instant move.
    const flight = planFlight(from, to, { durationMs: 0 });
    expect(flight.at(0)).toBe(to);
    expect(flight.done(0)).toBe(true);
  });

  it('takes the easing it is given', () => {
    const eased = planFlight(from, to, { durationMs: 100 });
    const straight = planFlight(from, to, { durationMs: 100, ease: linear });
    expect(eased.at(10).zoom).toBeLessThan(straight.at(10).zoom);
  });

  it('refuses to last a negative time', () => {
    expect(() => planFlight(from, to, { durationMs: -1 })).toThrowError(/negative/);
  });
});

describe('suggestedDuration', () => {
  it('takes longer for a longer move', () => {
    const from = view(0, 0, 8);
    const near = view(0.05, 0, 8);
    const far = view(40, 0, 8);
    expect(suggestedDuration(from, far)).toBeGreaterThan(suggestedDuration(from, near));
  });

  it('counts a change of zoom as distance', () => {
    const from = view(0, 0, 8);
    expect(suggestedDuration(from, view(0, 0, 16))).toBeGreaterThan(
      suggestedDuration(from, view(0, 0, 9)),
    );
  });

  it('never takes longer than a user will wait', () => {
    expect(suggestedDuration(view(-170, -60, 2), view(170, 60, 18))).toBeLessThanOrEqual(2000);
  });

  it('never finishes before it can be seen', () => {
    expect(suggestedDuration(view(0, 0, 8), view(0, 0, 8))).toBeGreaterThanOrEqual(150);
  });
});

describe('lookingAt', () => {
  it('moves the centre and nothing else', () => {
    const start = view(0, 0, 9, 30);
    const moved = lookingAt(start, 12, -3);
    expect(moved.centre.lon).toBeCloseTo(12, 9);
    expect(moved.zoom).toBe(9);
    expect(moved.bearing).toBe(30);
  });
});
