import { describe, expect, it } from 'vitest';
import { geometry, positionsOf, samePosition, type Position } from './geometry.js';
import {
  isCounterClockwise,
  isWindingNormalised,
  normalisePolygonWinding,
  normaliseWinding,
  reverseRing,
  signedRingArea,
} from './winding.js';

const CCW: number[][] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
  [0, 0],
];
const CW: number[][] = [...CCW].reverse();

function ring(values: number[][]): readonly Position[] {
  return values.map(([x, y]) => [x, y] as Position);
}

describe('signedRingArea', () => {
  it('is positive counter-clockwise and negative clockwise', () => {
    expect(signedRingArea(ring(CCW))).toBeGreaterThan(0);
    expect(signedRingArea(ring(CW))).toBeLessThan(0);
  });

  it('is twice the area of the square', () => {
    expect(Math.abs(signedRingArea(ring(CCW)))).toBe(200);
  });

  it('is unchanged by where the ring starts', () => {
    // Rotating a closed ring is the same ring written from a different corner.
    const rotated = ring([
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
      [10, 0],
    ]);
    expect(signedRingArea(rotated)).toBeCloseTo(signedRingArea(ring(CCW)), 9);
  });

  it('is zero for a ring with no area', () => {
    expect(
      signedRingArea(
        ring([
          [0, 0],
          [5, 5],
          [10, 10],
          [5, 5],
          [0, 0],
        ]),
      ),
    ).toBeCloseTo(0, 9);
  });

  it('reads a degenerate ring as clockwise', () => {
    expect(
      isCounterClockwise(
        ring([
          [0, 0],
          [1, 1],
          [0, 0],
          [0, 0],
        ]),
      ),
    ).toBe(false);
  });
});

describe('reverseRing', () => {
  it('turns the winding round', () => {
    expect(isCounterClockwise(reverseRing(ring(CCW)))).toBe(false);
    expect(isCounterClockwise(reverseRing(ring(CW)))).toBe(true);
  });

  it('leaves the ring starting where it started', () => {
    // A plain array reversal keeps the ring closed but moves its first corner,
    // which nothing downstream should have to know about.
    const reversed = reverseRing(ring(CCW));
    expect(reversed[0]).toEqual([0, 0]);
    expect(samePosition(reversed[0] as Position, reversed[reversed.length - 1] as Position)).toBe(
      true,
    );
  });

  it('holds the same corners', () => {
    const before = new Set(ring(CCW).map((p) => p.join(',')));
    const after = new Set(reverseRing(ring(CCW)).map((p) => p.join(',')));
    expect(after).toEqual(before);
  });

  it('undoes itself', () => {
    expect(reverseRing(reverseRing(ring(CCW)))).toEqual(ring(CCW));
  });

  it('leaves a ring of fewer than two alone', () => {
    expect(reverseRing([])).toEqual([]);
  });
});

describe('normalisePolygonWinding', () => {
  it('makes the exterior counter-clockwise and the holes clockwise', () => {
    const rings = normalisePolygonWinding([ring(CW), ring(CCW), ring(CCW)]);
    expect(isCounterClockwise(rings[0] as readonly Position[])).toBe(true);
    expect(isCounterClockwise(rings[1] as readonly Position[])).toBe(false);
    expect(isCounterClockwise(rings[2] as readonly Position[])).toBe(false);
  });

  it('leaves a polygon that already obeys the rule untouched', () => {
    const rings = [ring(CCW), ring(CW)];
    expect(normalisePolygonWinding(rings)).toEqual(rings);
  });

  it('takes the first ring as the exterior, not the largest', () => {
    // Reordering here would let a hole silently become the shape.
    const small = ring([
      [1, 1],
      [2, 1],
      [2, 2],
      [1, 2],
      [1, 1],
    ]);
    const rings = normalisePolygonWinding([small, ring(CCW)]);
    expect(rings[0]?.[0]).toEqual([1, 1]);
    expect(isCounterClockwise(rings[0] as readonly Position[])).toBe(true);
  });
});

describe('normaliseWinding', () => {
  it('fixes a polygon', () => {
    const value = geometry('Polygon', [CW, CCW]);
    expect(isWindingNormalised(value)).toBe(false);
    expect(isWindingNormalised(normaliseWinding(value))).toBe(true);
  });

  it('fixes every polygon of a multi polygon', () => {
    const value = geometry('MultiPolygon', [[CW], [CCW, CCW]]);
    expect(isWindingNormalised(value)).toBe(false);
    expect(isWindingNormalised(normaliseWinding(value))).toBe(true);
  });

  it('reaches into a collection', () => {
    const value = geometry('GeometryCollection', [
      geometry('Point', [1, 2]),
      geometry('Polygon', [CW]),
    ]);
    expect(isWindingNormalised(value)).toBe(false);
    expect(isWindingNormalised(normaliseWinding(value))).toBe(true);
  });

  it('leaves types without rings alone', () => {
    for (const value of [
      geometry('Point', [1, 2]),
      geometry('LineString', [
        [0, 0],
        [1, 1],
      ]),
      geometry('MultiPoint', [[0, 0]]),
    ]) {
      expect(normaliseWinding(value)).toBe(value);
      expect(isWindingNormalised(value)).toBe(true);
    }
  });

  it('keeps every position it started with', () => {
    const value = geometry('Polygon', [CW, CCW]);
    const before = positionsOf(value)
      .map((p) => p.join(','))
      .sort();
    const after = positionsOf(normaliseWinding(value))
      .map((p) => p.join(','))
      .sort();
    expect(after).toEqual(before);
  });

  it('does nothing the second time', () => {
    const once = normaliseWinding(geometry('MultiPolygon', [[CW, CCW]]));
    expect(normaliseWinding(once)).toEqual(once);
  });
});
