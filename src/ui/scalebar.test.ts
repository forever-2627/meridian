import { describe, expect, it } from 'vitest';
import { latLng } from '../engine/geodesy/types.js';
import { metresToMiles } from '../engine/core/units.js';
import { Viewport } from '../engine/viewport/camera.js';
import {
  NICE_STEPS,
  groundResolution,
  imperialLabel,
  metricLabel,
  niceBelow,
  scaleBar,
  scaleDenominator,
  scaleLabel,
} from './scalebar.js';

function at(lat: number, zoom: number): Viewport {
  return new Viewport({ centre: latLng(0, lat), zoom, width: 800, height: 600 });
}

describe('niceBelow', () => {
  it('takes the largest one, two or five that fits', () => {
    expect(niceBelow(1)).toBe(1);
    expect(niceBelow(1.9)).toBe(1);
    expect(niceBelow(2)).toBe(2);
    expect(niceBelow(4.9)).toBe(2);
    expect(niceBelow(5)).toBe(5);
    expect(niceBelow(9.9)).toBe(5);
    expect(niceBelow(10)).toBe(10);
  });

  it('works the same in every decade', () => {
    expect(niceBelow(3400)).toBe(2000);
    expect(niceBelow(0.34)).toBeCloseTo(0.2, 12);
    expect(niceBelow(670000)).toBe(500000);
  });

  it('never returns more than it was given', () => {
    for (let bound = 0.5; bound < 1e6; bound *= 1.37) {
      expect(niceBelow(bound)).toBeLessThanOrEqual(bound);
    }
  });

  it('offers only steps a reader can subdivide', () => {
    for (let bound = 1; bound < 1e5; bound *= 1.11) {
      const value = niceBelow(bound);
      const decade = Math.pow(10, Math.floor(Math.log10(value) + 1e-12));
      const step = value / decade;
      expect(NICE_STEPS.some((allowed) => Math.abs(allowed - step) < 1e-9)).toBe(true);
    }
  });

  it('refuses a bound that is not a positive number', () => {
    expect(() => niceBelow(0)).toThrow(/positive/);
    expect(() => niceBelow(Number.NaN)).toThrow(/positive/);
  });
});

describe('groundResolution', () => {
  it('halves with each zoom level', () => {
    const coarse = groundResolution(at(0, 8));
    const fine = groundResolution(at(0, 9));
    expect(coarse / fine).toBeCloseTo(2, 9);
  });

  it('shrinks away from the equator, by the cosine of the latitude', () => {
    const equator = groundResolution(at(0, 10));
    const sixty = groundResolution(at(60, 10));
    expect(sixty / equator).toBeCloseTo(0.5, 3);
  });

  it('differs between the top and the bottom of a tall view up north', () => {
    const viewport = new Viewport({
      centre: latLng(10, 65),
      zoom: 6,
      width: 400,
      height: 900,
    });
    const top = groundResolution(viewport, 0);
    const bottom = groundResolution(viewport, viewport.height);
    // Mercator stretches with latitude, so the northern edge covers less ground.
    expect(top).toBeLessThan(bottom);
    expect(bottom / top).toBeGreaterThan(1.05);
  });

  it('is about 156 metres a pixel at the equator at zoom 10', () => {
    expect(groundResolution(at(0, 10))).toBeCloseTo(152.87, 1);
  });
});

describe('scaleBar', () => {
  it('never draws wider than the room it was given', () => {
    for (let zoom = 1; zoom <= 18; zoom += 1) {
      expect(scaleBar(at(51.5, zoom), 120).pixels).toBeLessThanOrEqual(120);
    }
  });

  it('uses most of that room rather than a token stub', () => {
    for (let zoom = 3; zoom <= 18; zoom += 1) {
      // The worst case is a bound just under five, which takes two: a shade
      // over two fifths of the room. The gaps below one and two are wider.
      expect(scaleBar(at(51.5, zoom), 120).pixels).toBeGreaterThan(120 * 0.4);
    }
  });

  it('reports a length that agrees with the resolution it measured at', () => {
    const viewport = at(51.5, 12);
    const bar = scaleBar(viewport, 100, { y: 300 });
    expect(bar.metres / bar.pixels).toBeCloseTo(groundResolution(viewport, 300), 9);
  });

  it('shortens as the map is zoomed in', () => {
    const near = scaleBar(at(51.5, 15), 120).metres;
    const far = scaleBar(at(51.5, 9), 120).metres;
    expect(near).toBeLessThan(far);
  });

  it('gives an imperial bar a whole number of feet or miles', () => {
    for (let zoom = 4; zoom <= 18; zoom += 1) {
      const bar = scaleBar(at(51.5, zoom), 120, { system: 'imperial' });
      expect(bar.pixels).toBeLessThanOrEqual(120);
      expect(bar.label).toMatch(/^[\d.,]+ (ft|mi)$/);
    }
  });

  it('measures at the row it was told to, not at the centre', () => {
    const viewport = new Viewport({
      centre: latLng(10, 65),
      zoom: 6,
      width: 400,
      height: 900,
    });
    const top = scaleBar(viewport, 120, { y: 0 });
    const bottom = scaleBar(viewport, 120, { y: 900 });
    expect(top.metres / top.pixels).toBeLessThan(bottom.metres / bottom.pixels);
  });

  it('refuses to fit inside no room at all', () => {
    expect(() => scaleBar(at(0, 10), 0)).toThrow(/positive/);
  });
});

describe('labels', () => {
  it('writes metres below a kilometre and kilometres above it', () => {
    expect(metricLabel(200)).toBe('200 m');
    expect(metricLabel(1000)).toBe('1 km');
    expect(metricLabel(2000)).toBe('2 km');
    expect(metricLabel(1500)).toBe('1.5 km');
  });

  it('writes feet below a mile and miles above it', () => {
    expect(imperialLabel(100)).toMatch(/ ft$/);
    expect(imperialLabel(5000)).toMatch(/ mi$/);
    expect(imperialLabel(1609.344)).toBe('1 mi');
  });

  it('agrees with the unit conversions it is built on', () => {
    const metres = 8046.72;
    expect(imperialLabel(metres)).toBe(`${metresToMiles(metres)} mi`);
  });
});

describe('scaleDenominator', () => {
  it('grows as the map is zoomed out', () => {
    expect(scaleDenominator(at(0, 8))).toBeGreaterThan(scaleDenominator(at(0, 12)));
  });

  it('halves with each level, as the resolution does', () => {
    expect(scaleDenominator(at(0, 11)) / scaleDenominator(at(0, 12))).toBeCloseTo(2, 9);
  });

  it('is written as a ratio with grouped digits', () => {
    expect(scaleLabel(at(51.5, 10))).toMatch(/^1 : [\d,]+$/);
  });
});
