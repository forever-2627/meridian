import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { planeBox } from '../geometry/polygon.js';
import { vec2, type Vec2 } from '../geometry/vector.js';
import { boundsOfOriented, orientedBoxesOverlap } from './collision.js';
import {
  boxForRequest,
  labelRequest,
  placeAlongLine,
  placeLabels,
  screenOffset,
  type LabelRequest,
} from './placement.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function at(id: string, x: number, y: number, extra: Partial<LabelRequest> = {}): LabelRequest {
  return { id, position: vec2(x, y), width: 40, height: 12, ...extra };
}

describe('placeLabels', () => {
  it('places a lone label at its first choice', () => {
    const result = placeLabels([at('a', 100, 100, { anchors: ['right'] })]);
    expect(result.dropped).toEqual([]);
    expect(result.placed).toHaveLength(1);
    expect(result.placed[0]?.anchor).toBe('right');
  });

  it('places labels that do not touch', () => {
    const result = placeLabels([at('a', 0, 0), at('b', 500, 500), at('c', 0, 500)]);
    expect(result.dropped).toEqual([]);
    expect(result.placed).toHaveLength(3);
  });

  it('never places two overlapping boxes', () => {
    const next = lcg(7001);
    const requests = Array.from({ length: 250 }, (_, i) =>
      at(String(i), next() * 800, next() * 600, { padding: next() * 3 }),
    );
    const result = placeLabels(requests);
    for (let i = 0; i < result.placed.length; i += 1) {
      for (let j = i + 1; j < result.placed.length; j += 1) {
        const a = result.placed[i];
        const b = result.placed[j];
        if (a === undefined || b === undefined) continue;
        expect(orientedBoxesOverlap(a.box, b.box)).toBe(false);
      }
    }
    expect(result.placed.length + result.dropped.length).toBe(requests.length);
  });

  it('gives the highest priority its first choice', () => {
    const result = placeLabels([
      at('low', 100, 100, { priority: 1, anchors: ['right'] }),
      at('high', 110, 100, { priority: 9, anchors: ['right'] }),
    ]);
    expect(result.placed.map((label) => label.id)).toEqual(['high']);
    expect(result.dropped).toEqual(['low']);
  });

  it('breaks a priority tie by the order it was given', () => {
    const result = placeLabels([
      at('first', 100, 100, { anchors: ['right'] }),
      at('second', 110, 100, { anchors: ['right'] }),
    ]);
    expect(result.placed.map((label) => label.id)).toEqual(['first']);
  });

  it('falls back through the anchors in the order asked for', () => {
    const blocker = at('blocker', 100, 100, { priority: 5, anchors: ['right'] });
    const follower = at('follower', 100, 100, { anchors: ['right', 'left'] });
    const result = placeLabels([blocker, follower]);
    expect(result.placed.map((label) => label.anchor)).toEqual(['right', 'left']);
  });

  it('drops a label with no free anchor', () => {
    const crowd = Array.from({ length: 12 }, (_, i) =>
      at(`fill${i}`, 100 + i * 41, 100, { priority: 10 }),
    );
    const result = placeLabels([...crowd, at('late', 100, 100, { anchors: ['centre'] })]);
    expect(result.dropped).toContain('late');
  });

  it('gives the same answer every time it is asked', () => {
    const next = lcg(7011);
    const requests = Array.from({ length: 120 }, (_, i) =>
      at(String(i), next() * 400, next() * 400, { priority: Math.floor(next() * 3) }),
    );
    const once = placeLabels(requests);
    const twice = placeLabels(requests);
    expect(twice.placed.map((label) => `${label.id}:${label.anchor}`)).toEqual(
      once.placed.map((label) => `${label.id}:${label.anchor}`),
    );
    expect(twice.dropped).toEqual(once.dropped);
  });

  it('does not depend on the cell size', () => {
    const next = lcg(7021);
    const requests = Array.from({ length: 150 }, (_, i) =>
      at(String(i), next() * 700, next() * 500),
    );
    const answers = [8, 32, 64, 256].map((cellSize) =>
      placeLabels(requests, { cellSize }).placed.map((label) => `${label.id}:${label.anchor}`),
    );
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  });

  it('keeps padding between the labels it places', () => {
    const result = placeLabels([
      at('a', 100, 100, { priority: 2, anchors: ['right'], padding: 10 }),
      at('b', 145, 100, { anchors: ['right'], padding: 10 }),
    ]);
    expect(result.dropped).toEqual(['b']);
  });

  it('drops a label that would fall outside the region it is given', () => {
    const result = placeLabels([at('a', 5, 5, { anchors: ['left'] })], {
      within: planeBox(0, 0, 800, 600),
    });
    expect(result.dropped).toEqual(['a']);
  });

  it('finds another anchor rather than dropping when one is off the edge', () => {
    const result = placeLabels([at('a', 5, 300, { anchors: ['left', 'right'] })], {
      within: planeBox(0, 0, 800, 600),
    });
    expect(result.placed[0]?.anchor).toBe('right');
  });

  it('reports bounds matching the box it placed', () => {
    const result = placeLabels([at('a', 100, 100, { angle: 30 })]);
    const label = result.placed[0];
    if (label === undefined) throw new Error('nothing was placed');
    expect(label.bounds).toEqual(boundsOfOriented(label.box));
  });

  it('turns a label about the point it is pinned to', () => {
    // Not about its own middle: pivoting there slides the label off its marker
    // by an amount that grows with the length of the text.
    const request = at('a', 100, 100, { anchors: ['right'], angle: 90, width: 60 });
    const box = boxForRequest(request, 'right');
    expect(Math.hypot(box.centre.x - 100, box.centre.y - 100)).toBeCloseTo(30, 6);
    // A quarter turn clockwise on screen carries a label on the right to below.
    expect(box.centre.x).toBeCloseTo(100, 6);
    expect(box.centre.y).toBeCloseTo(130, 6);
  });

  it('applies the offset in screen axes', () => {
    const plain = boxForRequest(at('a', 100, 100, { anchors: ['top'] }), 'top');
    const shifted = boxForRequest(
      at('a', 100, 100, { anchors: ['top'], offset: screenOffset(0, -20) }),
      'top',
    );
    expect(shifted.centre.y).toBeCloseTo(plain.centre.y - 20, 9);
  });

  it('builds a request from a measured box', () => {
    const request = labelRequest('a', vec2(1, 2), { width: 30, height: 10 }, { priority: 3 });
    expect(request.width).toBe(30);
    expect(request.priority).toBe(3);
  });

  it('refuses a request it cannot use', () => {
    // Built lazily: a position of NaN is refused by the vector itself, and a
    // list built up front would throw before the loop that is meant to catch it.
    for (const build of [
      () => placeLabels([at('a', 0, 0, { width: -1 })]),
      () => placeLabels([at('a', 0, 0, { height: Number.NaN })]),
      () => placeLabels([{ id: 'a', position: { x: Number.NaN, y: 0 }, width: 4, height: 4 }]),
      () => placeLabels([at('a', 0, 0, { priority: Infinity })]),
      () => placeLabels([at('a', 0, 0, { anchors: [] })]),
    ]) {
      try {
        build();
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('placeAlongLine', () => {
  const straight: readonly Vec2[] = [vec2(0, 0), vec2(400, 0)];

  it('centres a label on a straight line', () => {
    const placement = placeAlongLine(straight, 100);
    expect(placement?.position.x).toBeCloseTo(200, 6);
    expect(placement?.position.y).toBeCloseTo(0, 6);
    expect(placement?.curvature).toBeCloseTo(0, 9);
  });

  it('reports the direction of the line', () => {
    expect(placeAlongLine(straight, 100)?.angle).toBeCloseTo(0, 6);
    expect(placeAlongLine([vec2(0, 0), vec2(0, 400)], 100)?.angle).toBeCloseTo(90, 6);
  });

  it('never reads upside down', () => {
    const next = lcg(7101);
    for (let trial = 0; trial < 200; trial += 1) {
      const angle = next() * 2 * Math.PI;
      const line = [vec2(0, 0), vec2(400 * Math.cos(angle), 400 * Math.sin(angle))];
      const placement = placeAlongLine(line, 80);
      if (placement === null) continue;
      expect(placement.angle).toBeGreaterThan(-90.000001);
      expect(placement.angle).toBeLessThanOrEqual(90.000001);
    }
  });

  it('folds a westward line rather than drawing it backwards', () => {
    const eastward = placeAlongLine([vec2(0, 0), vec2(400, 0)], 100)?.angle;
    const westward = placeAlongLine([vec2(400, 0), vec2(0, 0)], 100)?.angle;
    expect(westward).toBeCloseTo(eastward as number, 6);
  });

  it('avoids the kink in a bent line', () => {
    // A long straight run, a sharp corner, then another straight run. A label
    // that fits in either arm should not be laid across the corner.
    const line = [vec2(0, 0), vec2(300, 0), vec2(300, 300)];
    const placement = placeAlongLine(line, 120);
    expect(placement?.curvature).toBeCloseTo(0, 6);
    expect(placement?.start !== undefined && placement.start + 120).toBeTruthy();
  });

  it('takes the corner only when nothing else fits', () => {
    const line = [vec2(0, 0), vec2(60, 0), vec2(60, 60)];
    const placement = placeAlongLine(line, 100);
    expect(placement).not.toBeNull();
    expect(placement?.curvature).toBeGreaterThan(80);
  });

  it('prefers the middle when several places are equally straight', () => {
    const placement = placeAlongLine(straight, 40);
    expect(placement?.start).toBeCloseTo((400 - 40) / 2, 1);
  });

  it('gives nothing for a line shorter than the text', () => {
    expect(placeAlongLine([vec2(0, 0), vec2(50, 0)], 100)).toBeNull();
  });

  it('fits a label exactly as long as the line', () => {
    const placement = placeAlongLine([vec2(0, 0), vec2(100, 0)], 100);
    expect(placement?.start).toBeCloseTo(0, 9);
    expect(placement?.position.x).toBeCloseTo(50, 9);
  });

  it('measures its span along the line, not across the ends', () => {
    // A hairpin: the two ends are close together, but the line between them is
    // long, and the label has to fit along the line.
    const hairpin = [vec2(0, 0), vec2(200, 0), vec2(200, 10), vec2(0, 10)];
    expect(placeAlongLine(hairpin, 150)).not.toBeNull();
  });

  it('refuses a line of fewer than two points', () => {
    try {
      placeAlongLine([vec2(0, 0)], 10);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });

  it('refuses a width or a step that is not positive', () => {
    for (const build of [
      () => placeAlongLine(straight, 0),
      () => placeAlongLine(straight, 100, { step: 0 }),
      () => placeAlongLine(straight, 100, { step: Number.NaN }),
    ]) {
      try {
        build();
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});
