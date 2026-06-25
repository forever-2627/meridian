import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { vec2, type Vec2 } from '../geometry/vector.js';
import {
  MAX_CURVE_ORDER,
  hilbertIndex,
  hilbertPoint,
  manhattan,
  mortonIndex,
  mortonPoint,
  orderPointsAlongCurve,
  quantise,
} from './curve.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('mortonIndex', () => {
  it('interleaves the bits, x in the even positions', () => {
    expect(mortonIndex(0, 0, 4)).toBe(0);
    expect(mortonIndex(1, 0, 4)).toBe(1);
    expect(mortonIndex(0, 1, 4)).toBe(2);
    expect(mortonIndex(1, 1, 4)).toBe(3);
    expect(mortonIndex(2, 0, 4)).toBe(4);
    expect(mortonIndex(3, 3, 4)).toBe(15);
  });

  it('visits every cell exactly once', () => {
    for (const order of [1, 2, 3, 5]) {
      const side = 1 << order;
      const seen = new Set<number>();
      for (let x = 0; x < side; x += 1) {
        for (let y = 0; y < side; y += 1) seen.add(mortonIndex(x, y, order));
      }
      expect(seen.size).toBe(side * side);
      expect(Math.max(...seen)).toBe(side * side - 1);
      expect(Math.min(...seen)).toBe(0);
    }
  });

  it('round trips through mortonPoint', () => {
    for (const order of [1, 3, 6]) {
      const side = 1 << order;
      for (let x = 0; x < side; x += 1) {
        for (let y = 0; y < side; y += 1) {
          expect(mortonPoint(mortonIndex(x, y, order), order)).toEqual({ x, y });
        }
      }
    }
  });

  it('jumps across a power-of-two boundary', () => {
    // Cells (3, 0) and (4, 0) are neighbours; their Morton indices are not.
    const order = 4;
    const gap = Math.abs(mortonIndex(4, 0, order) - mortonIndex(3, 0, order));
    expect(gap).toBeGreaterThan(10);
  });

  it('refuses a cell outside the grid', () => {
    for (const [x, y] of [
      [-1, 0],
      [0, -1],
      [4, 0],
      [0, 4],
      [1.5, 0],
    ]) {
      try {
        mortonIndex(x as number, y as number, 2);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('hilbertIndex', () => {
  it('visits every cell exactly once', () => {
    for (const order of [1, 2, 3, 4, 6]) {
      const side = 1 << order;
      const seen = new Set<number>();
      for (let x = 0; x < side; x += 1) {
        for (let y = 0; y < side; y += 1) seen.add(hilbertIndex(x, y, order));
      }
      expect(seen.size).toBe(side * side);
      expect(Math.max(...seen)).toBe(side * side - 1);
      expect(Math.min(...seen)).toBe(0);
    }
  });

  it('round trips through hilbertPoint', () => {
    for (const order of [1, 2, 4, 7]) {
      const side = 1 << order;
      for (let index = 0; index < side * side; index += 1) {
        const cell = hilbertPoint(index, order);
        expect(hilbertIndex(cell.x, cell.y, order)).toBe(index);
      }
    }
  });

  it('never jumps: consecutive indices are always adjacent cells', () => {
    // This is the property that separates the Hilbert curve from Morton order,
    // and the only one either of them is really bought for.
    for (const order of [1, 2, 3, 4, 5, 6]) {
      const side = 1 << order;
      for (let index = 1; index < side * side; index += 1) {
        expect(manhattan(hilbertPoint(index - 1, order), hilbertPoint(index, order))).toBe(1);
      }
    }
  });

  it('does not jump where Morton order does', () => {
    const order = 4;
    const morton = Math.abs(mortonIndex(4, 0, order) - mortonIndex(3, 0, order));
    const hilbert = Math.abs(hilbertIndex(4, 0, order) - hilbertIndex(3, 0, order));
    expect(hilbert).toBeLessThan(morton);
  });

  it('starts and ends in opposite corners of the bottom edge', () => {
    for (const order of [1, 2, 3, 5]) {
      const side = 1 << order;
      expect(hilbertPoint(0, order)).toEqual({ x: 0, y: 0 });
      expect(hilbertPoint(side * side - 1, order)).toEqual({ x: side - 1, y: 0 });
    }
  });

  it('breaks a square window into fewer runs than Morton order does', () => {
    // The reason to pay for the rotation. A range query fetches the indices of
    // a window as a set of contiguous runs, and the count of runs is what
    // decides how many seeks it costs. Neither curve wins on the raw distance
    // between adjacent cells' indices — Morton is often better there — but
    // Hilbert wins on the quantity that matters.
    const order = 8;
    const side = 1 << order;
    const next = lcg(801);
    const runs = (index: (x: number, y: number) => number, x0: number, y0: number, w: number) => {
      const keys: number[] = [];
      for (let x = x0; x < x0 + w; x += 1) {
        for (let y = y0; y < y0 + w; y += 1) keys.push(index(x, y));
      }
      keys.sort((a, b) => a - b);
      let count = 1;
      for (let i = 1; i < keys.length; i += 1) {
        if ((keys[i] as number) !== (keys[i - 1] as number) + 1) count += 1;
      }
      return count;
    };

    let hilbertRuns = 0;
    let mortonRuns = 0;
    for (let trial = 0; trial < 300; trial += 1) {
      const w = 3 + Math.floor(next() * 12);
      const x0 = Math.floor(next() * (side - w));
      const y0 = Math.floor(next() * (side - w));
      hilbertRuns += runs((x, y) => hilbertIndex(x, y, order), x0, y0, w);
      mortonRuns += runs((x, y) => mortonIndex(x, y, order), x0, y0, w);
    }
    expect(hilbertRuns).toBeLessThan(mortonRuns);
  });

  it('refuses an order it cannot represent', () => {
    for (const bad of [0, -1, MAX_CURVE_ORDER + 1, 2.5]) {
      try {
        hilbertIndex(0, 0, bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('keeps the deepest allowed index inside a positive integer', () => {
    const side = 1 << MAX_CURVE_ORDER;
    const largest = hilbertIndex(side - 1, 0, MAX_CURVE_ORDER);
    expect(largest).toBe(side * side - 1);
    expect(largest).toBeGreaterThan(0);
    expect(Number.isSafeInteger(largest)).toBe(true);
  });

  it('refuses an index outside the grid', () => {
    try {
      hilbertPoint(16, 2);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('quantise', () => {
  it('puts the minimum in the first cell and the maximum in the last', () => {
    expect(quantise(0, 0, 100, 4)).toBe(0);
    expect(quantise(100, 0, 100, 4)).toBe(15);
  });

  it('spreads evenly across the range', () => {
    const order = 3;
    const counts = new Map<number, number>();
    for (let i = 0; i <= 800; i += 1) {
      const cell = quantise(i / 100, 0, 8, order);
      counts.set(cell, (counts.get(cell) ?? 0) + 1);
    }
    expect(counts.size).toBe(8);
  });

  it('never leaves the grid', () => {
    const next = lcg(811);
    for (let i = 0; i < 2000; i += 1) {
      const cell = quantise((next() - 0.2) * 300, 0, 100, 6);
      expect(cell).toBeGreaterThanOrEqual(0);
      expect(cell).toBeLessThan(64);
    }
  });

  it('puts everything in cell zero for a zero-width extent', () => {
    expect(quantise(5, 5, 5, 4)).toBe(0);
  });

  it('refuses an inverted extent', () => {
    try {
      quantise(1, 10, 0, 4);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_BOUNDS')).toBe(true);
    }
  });

  it('refuses a value that is not finite', () => {
    try {
      quantise(Number.NaN, 0, 1, 4);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('orderPointsAlongCurve', () => {
  const next = lcg(821);
  const points: Vec2[] = Array.from({ length: 500 }, () =>
    vec2((next() - 0.5) * 2000, (next() - 0.5) * 2000),
  );

  it('returns a permutation of the input indices', () => {
    const order = orderPointsAlongCurve(points);
    expect(order).toHaveLength(points.length);
    expect(new Set(order).size).toBe(points.length);
    expect(Math.min(...order)).toBe(0);
    expect(Math.max(...order)).toBe(points.length - 1);
  });

  it('brings neighbours closer together than the input order does', () => {
    const ordered = orderPointsAlongCurve(points).map((i) => points[i] as Vec2);
    const walk = (list: readonly Vec2[]): number => {
      let total = 0;
      for (let i = 1; i < list.length; i += 1) {
        total += Math.hypot(
          (list[i] as Vec2).x - (list[i - 1] as Vec2).x,
          (list[i] as Vec2).y - (list[i - 1] as Vec2).y,
        );
      }
      return total;
    };
    expect(walk(ordered)).toBeLessThan(walk(points) / 3);
  });

  it('is stable and repeatable', () => {
    expect(orderPointsAlongCurve(points)).toEqual(orderPointsAlongCurve(points));
  });

  it('breaks ties by the original index', () => {
    const same = [vec2(1, 1), vec2(1, 1), vec2(1, 1)];
    expect(orderPointsAlongCurve(same)).toEqual([0, 1, 2]);
  });

  it('handles an empty input and a single point', () => {
    expect(orderPointsAlongCurve([])).toEqual([]);
    expect(orderPointsAlongCurve([vec2(3, 4)])).toEqual([0]);
  });

  it('handles points sharing a coordinate', () => {
    const column = Array.from({ length: 20 }, (_, i) => vec2(5, i));
    const order = orderPointsAlongCurve(column);
    expect(new Set(order).size).toBe(20);
  });

  it('refuses a coordinate that is not finite', () => {
    try {
      orderPointsAlongCurve([vec2(0, 0), { x: Infinity, y: 0 }]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});
