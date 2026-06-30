import { describe, expect, it } from 'vitest';
import { WEB_MERCATOR_MAX_LATITUDE } from '../core/constants.js';
import { isGeoError } from '../core/errors.js';
import { normalizeBearing } from '../core/units.js';
import { rhumbBearing, rhumbDestination } from '../geodesy/rhumb.js';
import { latLng, type LatLng } from '../geodesy/types.js';
import { resolution } from '../tiling/pyramid.js';
import { Viewport, sameViewport, screenPoint, type ScreenPoint } from './camera.js';
import { worldSize } from './world.js';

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

/** The direction a screen offset points, in degrees clockwise from straight up. */
function screenAngle(from: ScreenPoint, to: ScreenPoint): number {
  return normalizeBearing((Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI);
}

describe('construction', () => {
  it('keeps what it is given', () => {
    const camera = view({ bearing: 45, tileSize: 512 });
    expect(camera.zoom).toBe(12);
    expect(camera.bearing).toBe(45);
    expect(camera.tileSize).toBe(512);
    expect(camera.width).toBe(800);
    expect(camera.height).toBe(600);
    expect(camera.centre.lat).toBeCloseTo(48.86, 9);
  });

  it('clamps the zoom into the allowed range', () => {
    expect(view({ zoom: 30 }).zoom).toBe(24);
    expect(view({ zoom: -4 }).zoom).toBe(0);
    expect(view({ zoom: 30, maxZoom: 18 }).zoom).toBe(18);
    expect(view({ zoom: 1, minZoom: 6 }).zoom).toBe(6);
  });

  it('normalises the bearing', () => {
    expect(view({ bearing: 370 }).bearing).toBeCloseTo(10, 9);
    expect(view({ bearing: -90 }).bearing).toBeCloseTo(270, 9);
    expect(view({ bearing: 360 }).bearing).toBeCloseTo(0, 9);
  });

  it('clamps the centre latitude to the Web Mercator limit', () => {
    expect(view({ centre: latLng(0, 89) }).centre.lat).toBeCloseTo(WEB_MERCATOR_MAX_LATITUDE, 9);
    expect(view({ centre: latLng(0, -90) }).centre.lat).toBeCloseTo(-WEB_MERCATOR_MAX_LATITUDE, 9);
  });

  it('folds the centre longitude', () => {
    expect(view({ centre: latLng(200, 0) }).centre.lon).toBeCloseTo(-160, 9);
  });

  it('refuses a size that is not positive', () => {
    for (const changes of [{ width: 0 }, { height: 0 }, { width: -10 }, { height: Infinity }]) {
      try {
        view(changes);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'INVALID_BOUNDS')).toBe(true);
      }
    }
  });

  it('refuses an inverted zoom range', () => {
    try {
      view({ minZoom: 10, maxZoom: 4 });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_ZOOM')).toBe(true);
    }
  });

  it('refuses fields that are not finite', () => {
    try {
      view({ zoom: Number.NaN });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_ZOOM')).toBe(true);
    }
    for (const changes of [{ bearing: Number.NaN }, { centre: { lon: 0, lat: Number.NaN } }]) {
      try {
        view(changes);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('reports the world size and the resolution', () => {
    const camera = view({ zoom: 7 });
    expect(camera.worldSize).toBeCloseTo(worldSize(7), 9);
    expect(camera.resolution).toBeCloseTo(resolution(7), 9);
  });

  it('carries everything unnamed across a with()', () => {
    const camera = view({ bearing: 30, tileSize: 512, minZoom: 2, maxZoom: 20 });
    const moved = camera.with({ zoom: 9 });
    expect(moved.zoom).toBe(9);
    expect(moved.bearing).toBe(30);
    expect(moved.tileSize).toBe(512);
    expect(moved.minZoom).toBe(2);
    expect(moved.maxZoom).toBe(20);
    expect(moved.centre).toEqual(camera.centre);
  });
});

describe('project', () => {
  it('draws the centre in the middle of the display', () => {
    for (const bearing of [0, 37, 90, 180, 300]) {
      const camera = view({ bearing });
      const screen = camera.project(camera.centre);
      expect(screen.x).toBeCloseTo(400, 6);
      expect(screen.y).toBeCloseTo(300, 6);
    }
  });

  it('puts north up and east right at a bearing of zero', () => {
    const camera = view();
    const north = rhumbDestination(camera.centre, 0, 2000);
    const east = rhumbDestination(camera.centre, 90, 2000);
    expect(camera.project(north).y).toBeLessThan(300);
    expect(camera.project(north).x).toBeCloseTo(400, 6);
    expect(camera.project(east).x).toBeGreaterThan(400);
    expect(camera.project(east).y).toBeCloseTo(300, 6);
  });

  it('puts east up at a bearing of ninety', () => {
    // The worked case the contract is pinned to: both sign conventions read as
    // reasonable and only this one is the one here.
    const camera = view({ bearing: 90 });
    const east = rhumbDestination(camera.centre, 90, 2000);
    const screen = camera.project(east);
    expect(screen.y).toBeLessThan(300);
    expect(screen.x).toBeCloseTo(400, 6);
  });

  it('agrees with the rhumb bearing, which Mercator draws as a straight line', () => {
    // An independent derivation: a rhumb line is straight on this plane and its
    // bearing is the angle it makes with up, so the screen angle has to be the
    // rhumb bearing less the viewport's own.
    const next = lcg(3101);
    for (let trial = 0; trial < 200; trial += 1) {
      const bearing = next() * 360;
      const camera = view({ bearing, centre: latLng((next() - 0.5) * 300, (next() - 0.5) * 120) });
      const course = next() * 360;
      const point = rhumbDestination(camera.centre, course, 200 + next() * 4000);
      const screen = camera.project(point);
      const expected = normalizeBearing(rhumbBearing(camera.centre, point) - bearing);
      expect(screenAngle(camera.screenCentre, screen)).toBeCloseTo(expected, 4);
    }
  });

  it('keeps the distance from the centre whatever the bearing', () => {
    const point = rhumbDestination(latLng(2.35, 48.86), 70, 3000);
    const distances = [0, 15, 90, 217, 330].map((bearing) => {
      const camera = view({ bearing });
      const screen = camera.project(point);
      return Math.hypot(screen.x - 400, screen.y - 300);
    });
    for (const value of distances) expect(value).toBeCloseTo(distances[0] as number, 6);
  });

  it('takes the short way across the antimeridian', () => {
    const camera = view({ centre: latLng(179.9, 0), zoom: 6 });
    const screen = camera.project(latLng(-179.9, 0));
    expect(screen.x).toBeGreaterThan(400);
    expect(screen.x - 400).toBeLessThan(worldSize(6) / 4);
  });

  it('round trips through unproject', () => {
    const next = lcg(3111);
    for (let trial = 0; trial < 300; trial += 1) {
      const camera = view({ bearing: next() * 360, zoom: 2 + next() * 16 });
      const anchor = screenPoint(next() * 800, next() * 600);
      const back = camera.project(camera.unproject(anchor));
      expect(back.x).toBeCloseTo(anchor.x, 5);
      expect(back.y).toBeCloseTo(anchor.y, 5);
    }
  });

  it('refuses screen coordinates that are not finite', () => {
    for (const bad of [screenPoint(Number.NaN, 0), screenPoint(0, Infinity)]) {
      try {
        view().unproject(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('panning', () => {
  it('slides the map the other way by exactly the delta', () => {
    const camera = view();
    const point = rhumbDestination(camera.centre, 200, 1500);
    const before = camera.project(point);
    const after = camera.panBy(60, -25).project(point);
    expect(after.x).toBeCloseTo(before.x - 60, 4);
    expect(after.y).toBeCloseTo(before.y + 25, 4);
  });

  it('drags in the screen direction whatever the bearing', () => {
    for (const bearing of [0, 45, 90, 200]) {
      const camera = view({ bearing });
      const point = rhumbDestination(camera.centre, 15, 900);
      const before = camera.project(point);
      const after = camera.panBy(40, 0).project(point);
      expect(after.x).toBeCloseTo(before.x - 40, 4);
      expect(after.y).toBeCloseTo(before.y, 4);
    }
  });

  it('moves the centre along the compass direction the screen delta names', () => {
    for (const bearing of [0, 90, 210]) {
      const camera = view({ bearing, zoom: 14 });
      const moved = camera.panBy(0, -100);
      // Up the screen is the bearing itself, by the definition of bearing.
      expect(rhumbBearing(camera.centre, moved.centre)).toBeCloseTo(bearing, 3);
    }
  });

  it('undoes itself', () => {
    const camera = view({ bearing: 33 });
    const there = camera.panBy(120, -75).panBy(-120, 75);
    expect(sameViewport(camera, there, 1e-6)).toBe(true);
  });

  it('wraps rather than stopping at the antimeridian', () => {
    const camera = view({ centre: latLng(179.99, 0), zoom: 3 });
    // A hundredth of the world at zoom 3 is 3.6 degrees, and 179.99 plus that
    // is past the seam rather than stopped at it.
    const moved = camera.panBy(worldSize(3) / 100, 0);
    expect(moved.centre.lon).toBeLessThan(0);
    expect(moved.centre.lon).toBeCloseTo(-176.41, 2);
  });

  it('puts a position in the middle with panTo', () => {
    const target = latLng(-73.98, 40.75);
    const camera = view().panTo(target);
    expect(camera.project(target).x).toBeCloseTo(400, 6);
    expect(camera.project(target).y).toBeCloseTo(300, 6);
  });

  it('refuses a delta that is not finite', () => {
    try {
      view().panBy(Number.NaN, 0);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('zoomAround', () => {
  it('keeps the ground under the anchor', () => {
    const next = lcg(3201);
    for (let trial = 0; trial < 200; trial += 1) {
      const camera = view({ bearing: next() * 360, zoom: 4 + next() * 12 });
      const anchor = screenPoint(next() * 800, next() * 600);
      const held = camera.unproject(anchor);
      const moved = camera.zoomAround(anchor, camera.zoom + (next() - 0.5) * 2);
      const landed = moved.project(held);
      expect(landed.x).toBeCloseTo(anchor.x, 4);
      expect(landed.y).toBeCloseTo(anchor.y, 4);
    }
  });

  it('holds the anchor across a jump of several levels', () => {
    // A correction computed at the old zoom survives a scroll wheel's small
    // steps and fails here, which is what makes this the case worth pinning.
    const camera = view({ zoom: 6, bearing: 20 });
    const anchor = screenPoint(710, 90);
    const held = camera.unproject(anchor);
    for (const delta of [-4, -1, 1, 4, 8]) {
      const landed = camera.zoomAround(anchor, camera.zoom + delta).project(held);
      expect(landed.x).toBeCloseTo(anchor.x, 3);
      expect(landed.y).toBeCloseTo(anchor.y, 3);
    }
  });

  it('is the same as a plain zoom when the anchor is the middle', () => {
    const camera = view({ bearing: 77 });
    const around = camera.zoomAround(camera.screenCentre, 15);
    expect(sameViewport(around, camera.zoomTo(15), 1e-6)).toBe(true);
  });

  it('changes nothing when the zoom does not change', () => {
    const camera = view();
    expect(sameViewport(camera.zoomAround(screenPoint(10, 20), 12), camera, 1e-9)).toBe(true);
  });

  it('moves the centre towards the anchor when zooming in', () => {
    const camera = view({ zoom: 8 });
    const anchor = screenPoint(800, 300);
    const moved = camera.zoomAround(anchor, 9);
    expect(moved.centre.lon).toBeGreaterThan(camera.centre.lon);
  });

  it('clamps rather than refusing a zoom beyond the range', () => {
    const camera = view({ zoom: 12, maxZoom: 14 });
    expect(camera.zoomAround(screenPoint(100, 100), 40).zoom).toBe(14);
  });
});

describe('rotateAround', () => {
  it('keeps the ground under the anchor', () => {
    const next = lcg(3301);
    for (let trial = 0; trial < 150; trial += 1) {
      const camera = view({ bearing: next() * 360, zoom: 5 + next() * 10 });
      const anchor = screenPoint(next() * 800, next() * 600);
      const held = camera.unproject(anchor);
      const landed = camera.rotateAround(anchor, next() * 360).project(held);
      expect(landed.x).toBeCloseTo(anchor.x, 4);
      expect(landed.y).toBeCloseTo(anchor.y, 4);
    }
  });

  it('is the same as a plain turn about the middle', () => {
    const camera = view();
    const around = camera.rotateAround(camera.screenCentre, 135);
    expect(sameViewport(around, camera.rotateTo(135), 1e-6)).toBe(true);
  });

  it('turns the map by exactly the difference', () => {
    const camera = view({ bearing: 10 });
    expect(camera.rotateAround(screenPoint(0, 0), 250).bearing).toBeCloseTo(250, 9);
  });
});

describe('containsPosition', () => {
  it('holds its own centre', () => {
    const camera = view();
    expect(camera.containsPosition(camera.centre)).toBe(true);
  });

  it('does not hold somewhere off the display', () => {
    const camera = view({ zoom: 14 });
    expect(camera.containsPosition(rhumbDestination(camera.centre, 45, 50_000))).toBe(false);
  });

  it('holds every corner it reports', () => {
    // Insetting by half a pixel keeps the test off the exact boundary, where a
    // round trip through the projection can land a hair either side of it and
    // an inclusive test is a coin toss rather than an assertion.
    const camera = view({ bearing: 62 });
    for (const corner of camera.corners()) {
      const inset = screenPoint(
        corner.x === 0 ? 0.5 : corner.x - 0.5,
        corner.y === 0 ? 0.5 : corner.y - 0.5,
      );
      expect(camera.containsPosition(camera.unproject(inset))).toBe(true);
    }
  });

  it('agrees with projecting and testing by hand', () => {
    const next = lcg(3401);
    const camera = view({ bearing: 120, zoom: 10 });
    for (let trial = 0; trial < 300; trial += 1) {
      const point: LatLng = rhumbDestination(camera.centre, next() * 360, next() * 20_000);
      const screen = camera.project(point);
      const inside =
        screen.x >= 0 && screen.x <= camera.width && screen.y >= 0 && screen.y <= camera.height;
      expect(camera.containsPosition(point)).toBe(inside);
    }
  });
});

describe('sameViewport', () => {
  it('holds for a viewport and its own copy', () => {
    const camera = view({ bearing: 12 });
    expect(sameViewport(camera, camera.with({}))).toBe(true);
  });

  it('separates viewports differing in any one field', () => {
    const camera = view({ bearing: 12 });
    expect(sameViewport(camera, camera.with({ zoom: 13 }))).toBe(false);
    expect(sameViewport(camera, camera.with({ bearing: 13 }))).toBe(false);
    expect(sameViewport(camera, camera.with({ width: 801 }))).toBe(false);
    expect(sameViewport(camera, camera.with({ height: 601 }))).toBe(false);
    expect(sameViewport(camera, camera.with({ tileSize: 512 }))).toBe(false);
    expect(sameViewport(camera, camera.panTo(latLng(0, 0)))).toBe(false);
  });
});
