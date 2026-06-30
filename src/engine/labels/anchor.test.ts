import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { boxCentre, boxHeight, boxWidth } from '../geometry/polygon.js';
import { vec2 } from '../geometry/vector.js';
import {
  ANCHORS,
  anchorFactors,
  anchorOffset,
  anchorTowards,
  anchorsAround,
  boxForAnchor,
  isAnchor,
  oppositeAnchor,
  type Anchor,
} from './anchor.js';

const POINT = vec2(100, 200);
const WIDTH = 40;
const HEIGHT = 12;

describe('anchorOffset', () => {
  it('puts the label above the point for top', () => {
    const box = boxForAnchor(POINT, WIDTH, HEIGHT, 'top');
    expect(box.maxY).toBeCloseTo(POINT.y, 9);
    expect(boxCentre(box).x).toBeCloseTo(POINT.x, 9);
  });

  it('puts the label below the point for bottom', () => {
    const box = boxForAnchor(POINT, WIDTH, HEIGHT, 'bottom');
    expect(box.minY).toBeCloseTo(POINT.y, 9);
    expect(boxCentre(box).x).toBeCloseTo(POINT.x, 9);
  });

  it('puts the label left of the point for left', () => {
    const box = boxForAnchor(POINT, WIDTH, HEIGHT, 'left');
    expect(box.maxX).toBeCloseTo(POINT.x, 9);
    expect(boxCentre(box).y).toBeCloseTo(POINT.y, 9);
  });

  it('puts the label right of the point for right', () => {
    const box = boxForAnchor(POINT, WIDTH, HEIGHT, 'right');
    expect(box.minX).toBeCloseTo(POINT.x, 9);
    expect(boxCentre(box).y).toBeCloseTo(POINT.y, 9);
  });

  it('centres the label on the point for centre', () => {
    const box = boxForAnchor(POINT, WIDTH, HEIGHT, 'centre');
    expect(boxCentre(box).x).toBeCloseTo(POINT.x, 9);
    expect(boxCentre(box).y).toBeCloseTo(POINT.y, 9);
  });

  it('puts a corner anchor diagonally, with the point on the corner', () => {
    const cases: ReadonlyArray<readonly [Anchor, number, number]> = [
      ['top-left', -1, -1],
      ['top-right', 1, -1],
      ['bottom-left', -1, 1],
      ['bottom-right', 1, 1],
    ];
    for (const [anchor, sx, sy] of cases) {
      const box = boxForAnchor(POINT, WIDTH, HEIGHT, anchor);
      const centre = boxCentre(box);
      expect(Math.sign(centre.x - POINT.x)).toBe(sx);
      expect(Math.sign(centre.y - POINT.y)).toBe(sy);
      expect(sx < 0 ? box.maxX : box.minX).toBeCloseTo(POINT.x, 9);
      expect(sy < 0 ? box.maxY : box.minY).toBeCloseTo(POINT.y, 9);
    }
  });

  it('keeps the size it was given, whatever the anchor', () => {
    for (const anchor of ANCHORS) {
      const box = boxForAnchor(POINT, WIDTH, HEIGHT, anchor);
      expect(boxWidth(box)).toBeCloseTo(WIDTH, 9);
      expect(boxHeight(box)).toBeCloseTo(HEIGHT, 9);
    }
  });

  it('adds the offset in screen axes', () => {
    const plain = boxForAnchor(POINT, WIDTH, HEIGHT, 'top');
    const shifted = boxForAnchor(POINT, WIDTH, HEIGHT, 'top', vec2(5, -8));
    expect(shifted.minX - plain.minX).toBeCloseTo(5, 9);
    expect(shifted.minY - plain.minY).toBeCloseTo(-8, 9);
  });

  it('places nine distinct boxes', () => {
    const seen = new Set(
      ANCHORS.map((anchor) => {
        const box = boxForAnchor(POINT, WIDTH, HEIGHT, anchor);
        return `${box.minX},${box.minY}`;
      }),
    );
    expect(seen.size).toBe(ANCHORS.length);
  });

  it('reports factors that agree with the offsets', () => {
    for (const anchor of ANCHORS) {
      const factors = anchorFactors(anchor);
      const offset = anchorOffset(anchor, WIDTH, HEIGHT);
      expect(offset.x).toBeCloseTo(factors.x * WIDTH, 9);
      expect(offset.y).toBeCloseTo(factors.y * HEIGHT, 9);
    }
  });

  it('refuses a size that is not usable', () => {
    for (const [w, h] of [
      [-1, 10],
      [10, Number.NaN],
    ]) {
      try {
        anchorOffset('top', w as number, h as number);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('oppositeAnchor', () => {
  it('is an involution', () => {
    for (const anchor of ANCHORS) {
      expect(oppositeAnchor(oppositeAnchor(anchor))).toBe(anchor);
    }
  });

  it('leaves centre alone', () => {
    expect(oppositeAnchor('centre')).toBe('centre');
  });

  it('reflects the box through the point', () => {
    for (const anchor of ANCHORS) {
      const here = boxCentre(boxForAnchor(POINT, WIDTH, HEIGHT, anchor));
      const there = boxCentre(boxForAnchor(POINT, WIDTH, HEIGHT, oppositeAnchor(anchor)));
      expect((here.x + there.x) / 2).toBeCloseTo(POINT.x, 9);
      expect((here.y + there.y) / 2).toBeCloseTo(POINT.y, 9);
    }
  });
});

describe('anchorTowards', () => {
  it('reads the eight compass directions', () => {
    const cases: ReadonlyArray<readonly [number, number, Anchor]> = [
      [0, -1, 'top'],
      [1, -1, 'top-right'],
      [1, 0, 'right'],
      [1, 1, 'bottom-right'],
      [0, 1, 'bottom'],
      [-1, 1, 'bottom-left'],
      [-1, 0, 'left'],
      [-1, -1, 'top-left'],
    ];
    for (const [x, y, expected] of cases) {
      expect(anchorTowards(vec2(x, y))).toBe(expected);
    }
  });

  it('gives centre for no direction at all', () => {
    expect(anchorTowards(vec2(0, 0))).toBe('centre');
  });

  it('does not care about the length', () => {
    expect(anchorTowards(vec2(0, -0.001))).toBe('top');
    expect(anchorTowards(vec2(0, -9999))).toBe('top');
  });

  it('puts the label on the side the direction points to', () => {
    for (const [x, y] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ]) {
      const anchor = anchorTowards(vec2(x as number, y as number));
      const centre = boxCentre(boxForAnchor(POINT, WIDTH, HEIGHT, anchor));
      expect(Math.sign(centre.x - POINT.x)).toBe(Math.sign(x as number));
      expect(Math.sign(centre.y - POINT.y)).toBe(Math.sign(y as number));
    }
  });
});

describe('anchorsAround', () => {
  it('starts at the preference', () => {
    expect(anchorsAround('right')[0]).toBe('right');
  });

  it('offers every anchor exactly once', () => {
    for (const anchor of ANCHORS) {
      const order = anchorsAround(anchor);
      expect(new Set(order).size).toBe(ANCHORS.length);
      expect(order).toHaveLength(ANCHORS.length);
    }
  });

  it('offers the neighbours before the far side', () => {
    const order = anchorsAround('top');
    expect(order.indexOf('top-right')).toBeLessThan(order.indexOf('bottom'));
    expect(order.indexOf('top-left')).toBeLessThan(order.indexOf('bottom'));
  });

  it('leaves centre until last, since a label there hides its own marker', () => {
    for (const anchor of ANCHORS) {
      if (anchor === 'centre') continue;
      const order = anchorsAround(anchor);
      expect(order[order.length - 1]).toBe('centre');
    }
  });
});

describe('isAnchor', () => {
  it('accepts every anchor and nothing else', () => {
    for (const anchor of ANCHORS) expect(isAnchor(anchor)).toBe(true);
    for (const bad of ['middle', 'TOP', '', 'top left', 'constructor']) {
      expect(isAnchor(bad)).toBe(false);
    }
  });
});
