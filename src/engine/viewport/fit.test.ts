import { describe, expect, it } from 'vitest';
import { DEFAULT_TILE_SIZE_PX } from '../core/constants.js';
import { isGeoError } from '../core/errors.js';
import {
  bounds,
  boundsContain,
  crossesAntimeridian,
  latLng,
  type Bounds,
} from '../geodesy/types.js';
import { Viewport, type ScreenPoint } from './camera.js';
import { fitBounds, fitPoints, padding, zoomForBounds } from './fit.js';
import { viewportBounds } from './visible.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function view(changes: Partial<ConstructorParameters<typeof Viewport>[0]> = {}): Viewport {
  return new Viewport({
    centre: latLng(2.35, 48.86),
    zoom: 12,
    width: 800,
    height: 600,
    ...changes,
  });
}

/** Every corner of a box, as positions. */
function cornersOf(box: Bounds): readonly ReturnType<typeof latLng>[] {
  return [
    latLng(box.west, box.north),
    latLng(box.east, box.north),
    latLng(box.east, box.south),
    latLng(box.west, box.south),
  ];
}

function inside(
  point: ScreenPoint,
  left: number,
  top: number,
  right: number,
  bottom: number,
): boolean {
  const slack = 1e-6;
  return (
    point.x >= left - slack &&
    point.x <= right + slack &&
    point.y >= top - slack &&
    point.y <= bottom + slack
  );
}

describe('zoomForBounds', () => {
  it('matches the closed form for a box the width binds', () => {
    // A wide, short box on a north-up map: the world has to be exactly as many
    // pixels across as fits the longitude span into the display's width, and
    // that is worldSize = width * 360 / span.
    const camera = view();
    for (const span of [0.5, 3, 40, 120]) {
      const box = bounds(-span / 2, -0.05, span / 2, 0.05);
      const expected = Math.log2((800 * 360) / (span * DEFAULT_TILE_SIZE_PX));
      expect(zoomForBounds(camera, box)).toBeCloseTo(expected, 6);
    }
  });

  it('takes the binding direction of the two', () => {
    const camera = view();
    const wide = bounds(-20, -1, 20, 1);
    const tall = bounds(-1, -20, 1, 20);
    expect(zoomForBounds(camera, wide)).toBeLessThan(zoomForBounds(camera, bounds(-2, -1, 2, 1)));
    expect(zoomForBounds(camera, tall)).toBeLessThan(zoomForBounds(camera, bounds(-1, -2, 1, 2)));
  });

  it('zooms further out under a bearing', () => {
    const box = bounds(-4, -3, 4, 3);
    const northUp = zoomForBounds(view(), box);
    for (const bearing of [20, 45, 70, 110]) {
      expect(zoomForBounds(view({ bearing }), box)).toBeLessThan(northUp);
    }
  });

  it('is unchanged by a half turn', () => {
    const box = bounds(-4, -3, 4, 3);
    expect(zoomForBounds(view({ bearing: 180 }), box)).toBeCloseTo(zoomForBounds(view(), box), 9);
  });

  it('takes the ceiling for a box with no extent', () => {
    const camera = view({ maxZoom: 21 });
    const point = bounds(5, 5, 5, 5);
    expect(zoomForBounds(camera, point)).toBe(21);
    expect(zoomForBounds(camera, point, { maxZoom: 17 })).toBe(17);
  });

  it('honours a ceiling below what the box would allow', () => {
    const camera = view();
    const tiny = bounds(-0.0001, -0.0001, 0.0001, 0.0001);
    expect(zoomForBounds(camera, tiny)).toBeGreaterThan(18);
    expect(zoomForBounds(camera, tiny, { maxZoom: 16 })).toBe(16);
  });

  it('does not go below the viewport minimum', () => {
    const camera = view({ minZoom: 4 });
    expect(zoomForBounds(camera, bounds(-180, -85, 180, 85))).toBe(4);
  });

  it('measures a box across the antimeridian by its short side', () => {
    const camera = view();
    const across = bounds(170, -5, -170, 5);
    const equivalent = bounds(-10, -5, 10, 5);
    expect(crossesAntimeridian(across)).toBe(true);
    expect(zoomForBounds(camera, across)).toBeCloseTo(zoomForBounds(camera, equivalent), 6);
  });

  it('refuses padding that leaves no room', () => {
    for (const pad of [padding(400), { left: 700, right: 200 }, { top: 300, bottom: 300 }]) {
      try {
        zoomForBounds(view(), bounds(-1, -1, 1, 1), { padding: pad });
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'INVALID_BOUNDS')).toBe(true);
      }
    }
  });

  it('refuses a ceiling below the viewport minimum', () => {
    try {
      zoomForBounds(view({ minZoom: 8 }), bounds(-1, -1, 1, 1), { maxZoom: 3 });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_ZOOM')).toBe(true);
    }
  });
});

describe('fitBounds', () => {
  it('puts every corner of the box on the display', () => {
    const next = lcg(5101);
    for (let trial = 0; trial < 120; trial += 1) {
      const west = (next() - 0.5) * 300;
      const south = (next() - 0.5) * 120;
      const box = bounds(west, south, west + 0.2 + next() * 30, south + 0.2 + next() * 30);
      const camera = fitBounds(view({ bearing: next() * 360 }), box);
      for (const corner of cornersOf(box)) {
        expect(inside(camera.project(corner), 0, 0, camera.width, camera.height)).toBe(true);
      }
    }
  });

  it('fits tightly: one more level and the box no longer fits', () => {
    const next = lcg(5111);
    for (let trial = 0; trial < 60; trial += 1) {
      const west = (next() - 0.5) * 200;
      const south = (next() - 0.5) * 100;
      const box = bounds(west, south, west + 1 + next() * 20, south + 1 + next() * 20);
      const camera = fitBounds(view({ bearing: next() * 360 }), box);
      const closer = camera.with({ zoom: camera.zoom + 0.1 });
      const escaped = cornersOf(box).some(
        (corner) => !inside(closer.project(corner), 0, 0, closer.width, closer.height),
      );
      expect(escaped).toBe(true);
    }
  });

  it('centres the box on the display', () => {
    const box = bounds(-3, 40, 7, 50);
    const camera = fitBounds(view(), box);
    const centre = camera.project(
      latLng((box.west + box.east) / 2, camera.unproject(camera.screenCentre).lat),
    );
    expect(centre.x).toBeCloseTo(400, 4);
  });

  it('keeps the box inside the padding', () => {
    const box = bounds(-3, 40, 7, 50);
    const camera = fitBounds(view(), box, { padding: 80 });
    for (const corner of cornersOf(box)) {
      expect(inside(camera.project(corner), 80, 80, 720, 520)).toBe(true);
    }
  });

  it('moves the centre for padding that is not symmetric', () => {
    const box = bounds(-3, 40, 7, 50);
    const even = fitBounds(view(), box, { padding: 40 });
    const heavy = fitBounds(view(), box, {
      padding: { left: 240, top: 40, right: 40, bottom: 40 },
    });
    // Room taken from the left pushes what remains to the right, so the box is
    // drawn further right and the centre of the map moves west of it.
    expect(heavy.centre.lon).toBeLessThan(even.centre.lon);
    for (const corner of cornersOf(box)) {
      expect(inside(heavy.project(corner), 240, 40, 760, 560)).toBe(true);
    }
  });

  it('agrees with the bounds it reports back', () => {
    const next = lcg(5121);
    for (let trial = 0; trial < 60; trial += 1) {
      const west = (next() - 0.5) * 200;
      const south = (next() - 0.5) * 100;
      const box = bounds(west, south, west + 0.5 + next() * 20, south + 0.5 + next() * 20);
      // A pixel of padding keeps the corners off the exact edge, where a fit is
      // tight by construction and an inclusive test is a coin toss.
      const camera = fitBounds(view(), box, { padding: 1 });
      const shown = viewportBounds(camera);
      for (const corner of cornersOf(box)) {
        expect(boundsContain(shown, corner)).toBe(true);
      }
    }
  });

  it('fits a box across the antimeridian without turning it inside out', () => {
    const camera = fitBounds(view(), bounds(170, -5, -170, 5));
    expect(camera.zoom).toBeGreaterThan(4);
    expect(Math.abs(camera.centre.lon)).toBeGreaterThan(175);
    for (const corner of cornersOf(bounds(170, -5, -170, 5))) {
      expect(inside(camera.project(corner), 0, 0, 800, 600)).toBe(true);
    }
  });

  it('takes the zoom zoomForBounds reports', () => {
    const box = bounds(-3, 40, 7, 50);
    for (const bearing of [0, 55, 190]) {
      const camera = view({ bearing });
      expect(fitBounds(camera, box).zoom).toBeCloseTo(zoomForBounds(camera, box), 9);
    }
  });

  it('keeps the bearing and the size it was given', () => {
    const camera = fitBounds(view({ bearing: 137, tileSize: 512 }), bounds(-3, 40, 7, 50));
    expect(camera.bearing).toBeCloseTo(137, 9);
    expect(camera.tileSize).toBe(512);
    expect(camera.width).toBe(800);
  });
});

describe('fitPoints', () => {
  it('shows every point it was given', () => {
    const points = [latLng(-9.14, 38.72), latLng(2.35, 48.86), latLng(12.5, 41.9)];
    const camera = fitPoints(view(), points, { padding: 20 });
    for (const point of points) {
      expect(inside(camera.project(point), 20, 20, 780, 580)).toBe(true);
    }
  });

  it('is the same as fitting the box around them', () => {
    const points = [latLng(-9.14, 38.72), latLng(2.35, 48.86), latLng(12.5, 41.9)];
    const camera = fitPoints(view(), points);
    expect(camera.zoom).toBeCloseTo(fitBounds(view(), bounds(-9.14, 38.72, 12.5, 48.86)).zoom, 9);
  });

  it('takes the ceiling for a single point', () => {
    expect(fitPoints(view({ maxZoom: 19 }), [latLng(2.35, 48.86)]).zoom).toBe(19);
  });
});
