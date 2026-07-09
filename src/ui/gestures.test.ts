import { describe, expect, it } from 'vitest';
import { isGeoError } from '../engine/core/errors.js';
import { latLng } from '../engine/geodesy/types.js';
import { screenPoint, Viewport } from '../engine/viewport/camera.js';
import {
  IDLE,
  doubleClickZoom,
  dragTo,
  keyPan,
  keyZoom,
  midpoint,
  pinchTo,
  pointerDown,
  pointerUp,
  spread,
  twist,
  wheelZoom,
} from './gestures.js';

function view(zoom = 8, bearing = 0): Viewport {
  return new Viewport({
    centre: latLng(-0.1276, 51.5072),
    zoom,
    bearing,
    width: 800,
    height: 600,
  });
}

const P = (id: number, x: number, y: number) => ({ id, at: screenPoint(x, y) });

describe('dragging', () => {
  it('moves the ground with the pointer', () => {
    const start = view();
    const state = pointerDown(IDLE, start, P(1, 400, 300));
    const moved = dragTo(state, P(1, 500, 300)) as Viewport;
    // The map has moved east under a westward drag of the ground, so what was
    // in the middle is now a hundred pixels to the right.
    const was = start.centre;
    expect(moved.project(was).x).toBeCloseTo(500, 6);
    expect(moved.project(was).y).toBeCloseTo(300, 6);
  });

  it('measures every move against where the drag began', () => {
    // A drag applied a step at a time accumulates the rounding of every
    // intermediate move, which reads as the map creeping under a still finger.
    const start = view();
    const state = pointerDown(IDLE, start, P(1, 100, 100));
    const straight = dragTo(state, P(1, 260, 190)) as Viewport;
    let stepwise = dragTo(state, P(1, 180, 145)) as Viewport;
    stepwise = dragTo(pointerDown(IDLE, stepwise, P(1, 180, 145)), P(1, 260, 190)) as Viewport;
    expect(stepwise.centre.lon).toBeCloseTo(straight.centre.lon, 9);
    expect(stepwise.centre.lat).toBeCloseTo(straight.centre.lat, 9);
  });

  it('moves the same distance on screen at any latitude', () => {
    const south = new Viewport({ centre: latLng(0, 0), zoom: 6, width: 800, height: 600 });
    const north = new Viewport({ centre: latLng(0, 75), zoom: 6, width: 800, height: 600 });
    const drag = (from: Viewport): number => {
      const state = pointerDown(IDLE, from, P(1, 400, 300));
      const moved = dragTo(state, P(1, 500, 300)) as Viewport;
      return moved.project(from.centre).x - 400;
    };
    expect(drag(south)).toBeCloseTo(drag(north), 6);
  });

  it('does nothing with no pointer down', () => {
    expect(dragTo(IDLE, P(1, 10, 10))).toBeNull();
  });

  it('does nothing for a pointer it was not tracking', () => {
    const state = pointerDown(IDLE, view(), P(1, 10, 10));
    expect(dragTo(state, P(2, 20, 20))).toBeNull();
  });

  it('forgets everything once the last pointer lifts', () => {
    const state = pointerDown(IDLE, view(), P(1, 10, 10));
    expect(pointerUp(state, view(), 1)).toEqual(IDLE);
  });

  it('turns a lifted pinch into a drag from where things are now', () => {
    const start = view();
    let state = pointerDown(IDLE, start, P(1, 300, 300));
    state = pointerDown(state, start, P(2, 500, 300));
    const after = view(9);
    state = pointerUp(state, after, 2);
    expect(state.pointers).toHaveLength(1);
    expect(state.start).toBe(after);
    const dragged = dragTo(state, P(1, 350, 300)) as Viewport;
    expect(dragged.zoom).toBe(9);
  });
});

describe('pinching', () => {
  it('reads fingers moving twice as far apart as one zoom level', () => {
    // Zoom counts doublings, so the ratio of the spreads is the answer whatever
    // the level was.
    const start = view(8);
    let state = pointerDown(IDLE, start, P(1, 300, 300));
    state = pointerDown(state, start, P(2, 500, 300));
    const zoomed = pinchTo(state, [P(1, 200, 300), P(2, 600, 300)]) as Viewport;
    expect(zoomed.zoom).toBeCloseTo(9, 9);
  });

  it('keeps the ground between the fingers between them', () => {
    const start = view(8);
    let state = pointerDown(IDLE, start, P(1, 300, 200));
    state = pointerDown(state, start, P(2, 500, 400));
    const held = start.unproject(midpoint(screenPoint(300, 200), screenPoint(500, 400)));
    const after = pinchTo(state, [P(1, 250, 150), P(2, 550, 450)]) as Viewport;
    const now = after.project(held);
    expect(now.x).toBeCloseTo(400, 4);
    expect(now.y).toBeCloseTo(300, 4);
  });

  it('follows fingers that slide as well as spread', () => {
    const start = view(8);
    let state = pointerDown(IDLE, start, P(1, 300, 300));
    state = pointerDown(state, start, P(2, 500, 300));
    const held = start.unproject(screenPoint(400, 300));
    const after = pinchTo(state, [P(1, 500, 300), P(2, 700, 300)]) as Viewport;
    expect(after.zoom).toBeCloseTo(8, 9);
    expect(after.project(held).x).toBeCloseTo(600, 4);
  });

  it('leaves the bearing alone unless asked to turn', () => {
    const start = view(8);
    let state = pointerDown(IDLE, start, P(1, 300, 300));
    state = pointerDown(state, start, P(2, 500, 300));
    const straight = pinchTo(state, [P(1, 300, 200), P(2, 500, 400)]) as Viewport;
    expect(straight.bearing).toBe(0);
    const turned = pinchTo(state, [P(1, 300, 200), P(2, 500, 400)], { rotate: true }) as Viewport;
    expect(turned.bearing).toBeCloseTo(45, 6);
  });

  it('does nothing when a finger has not moved apart at all', () => {
    const start = view();
    let state = pointerDown(IDLE, start, P(1, 300, 300));
    state = pointerDown(state, start, P(2, 300, 300));
    expect(pinchTo(state, [P(1, 300, 300), P(2, 400, 300)])).toBeNull();
  });

  it('does nothing with one finger', () => {
    const state = pointerDown(IDLE, view(), P(1, 300, 300));
    expect(pinchTo(state, [P(1, 320, 300)])).toBeNull();
  });
});

describe('the wheel', () => {
  it('zooms in when the wheel is pushed away', () => {
    const start = view(8);
    expect(wheelZoom(start, screenPoint(400, 300), -120).zoom).toBeGreaterThan(8);
    expect(wheelZoom(start, screenPoint(400, 300), 120).zoom).toBeLessThan(8);
  });

  it('keeps the ground under the cursor', () => {
    const start = view(8);
    const anchor = screenPoint(120, 500);
    const held = start.unproject(anchor);
    const after = wheelZoom(start, anchor, -120);
    expect(after.project(held).x).toBeCloseTo(anchor.x, 4);
    expect(after.project(held).y).toBeCloseTo(anchor.y, 4);
  });

  it('cannot fling the map across several levels in one event', () => {
    // A trackpad reports in pixels and a mouse in notches, and an unclamped
    // reading of a large delta jumps five zooms at once.
    const start = view(8);
    expect(wheelZoom(start, screenPoint(400, 300), -4000, { fine: true }).zoom).toBeCloseTo(9, 9);
  });

  it('reads a trackpad more finely than a notch', () => {
    const start = view(8);
    const fine = wheelZoom(start, screenPoint(400, 300), -12, { fine: true });
    const notch = wheelZoom(start, screenPoint(400, 300), -12);
    expect(fine.zoom - 8).toBeLessThan(notch.zoom - 8);
  });

  it('refuses a delta that is not a number', () => {
    try {
      wheelZoom(view(), screenPoint(0, 0), Number.NaN);
      throw new Error('expected a failure');
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('the keyboard', () => {
  it('pans a fixed number of pixels whatever the zoom', () => {
    // A key that moved a fixed number of degrees would crawl at zoom eighteen
    // and jump a country at zoom two.
    for (const zoom of [3, 10, 17]) {
      const start = view(zoom);
      const moved = keyPan(start, 'ArrowRight') as Viewport;
      expect(moved.project(start.centre).x).toBeCloseTo(400 - 80, 4);
    }
  });

  it('moves the way the arrow points', () => {
    const start = view();
    expect((keyPan(start, 'ArrowUp') as Viewport).centre.lat).toBeGreaterThan(start.centre.lat);
    expect((keyPan(start, 'ArrowDown') as Viewport).centre.lat).toBeLessThan(start.centre.lat);
    expect((keyPan(start, 'ArrowLeft') as Viewport).centre.lon).toBeLessThan(start.centre.lon);
  });

  it('ignores a key that means nothing here', () => {
    expect(keyPan(view(), 'q')).toBeNull();
    expect(keyZoom(view(), 'q')).toBeNull();
  });

  it('zooms on plus and minus', () => {
    expect((keyZoom(view(8), '+') as Viewport).zoom).toBe(9);
    expect((keyZoom(view(8), '-') as Viewport).zoom).toBe(7);
  });

  it('refuses a pan step that is not positive', () => {
    expect(() => keyPan(view(), 'ArrowUp', 0)).toThrowError(/positive/);
  });
});

describe('double click', () => {
  it('zooms in about the point clicked, and out with a modifier', () => {
    const start = view(8);
    const anchor = screenPoint(700, 100);
    const held = start.unproject(anchor);
    const inward = doubleClickZoom(start, anchor);
    expect(inward.zoom).toBe(9);
    expect(inward.project(held).x).toBeCloseTo(anchor.x, 4);
    // Out, not back: a double click is not an undo, and treating it as one
    // leaves the map somewhere the user did not put it.
    expect(doubleClickZoom(start, anchor, true).zoom).toBe(7);
  });
});

describe('screen arithmetic', () => {
  it('measures a midpoint, a spread and a twist', () => {
    expect(midpoint(screenPoint(0, 0), screenPoint(10, 20))).toEqual(screenPoint(5, 10));
    expect(spread(screenPoint(0, 0), screenPoint(3, 4))).toBe(5);
    expect(twist(screenPoint(0, 0), screenPoint(0, -10))).toBeCloseTo(0, 9);
    expect(twist(screenPoint(0, 0), screenPoint(10, 0))).toBeCloseTo(90, 9);
  });
});
