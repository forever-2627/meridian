import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { distanceToLine, polylineLength, segment } from './segment.js';
import { ringArea } from './polygon.js';
import {
  douglasPeuckerIndices,
  simplificationError,
  simplifyDouglasPeucker,
  simplifyRing,
  simplifyVisvalingam,
  visvalingamWeights,
} from './simplify.js';
import { vec2, vecClose, type Vec2 } from './vector.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** A wandering track: a random walk with enough structure to have real detail. */
function track(seed: number, count: number, step = 10): Vec2[] {
  const next = lcg(seed);
  const points: Vec2[] = [vec2(0, 0)];
  let heading = 0;
  for (let i = 1; i < count; i += 1) {
    heading += (next() - 0.5) * 0.9;
    const previous = points[i - 1] as Vec2;
    points.push(vec2(previous.x + step * Math.cos(heading), previous.y + step * Math.sin(heading)));
  }
  return points;
}

const straight: Vec2[] = Array.from({ length: 50 }, (_, i) => vec2(i, 0));

describe('simplifyDouglasPeucker', () => {
  it('keeps both endpoints', () => {
    const points = track(1, 200);
    for (const tolerance of [0, 1, 5, 50, 5000]) {
      const kept = simplifyDouglasPeucker(points, tolerance);
      expect(vecClose(kept[0] as Vec2, points[0] as Vec2, 1e-12)).toBe(true);
      expect(
        vecClose(kept[kept.length - 1] as Vec2, points[points.length - 1] as Vec2, 1e-12),
      ).toBe(true);
    }
  });

  it('collapses a straight run to its two ends', () => {
    expect(simplifyDouglasPeucker(straight, 0.001)).toHaveLength(2);
  });

  it('keeps a point that stands off the chord', () => {
    const bent = [vec2(0, 0), vec2(5, 4), vec2(10, 0)];
    expect(simplifyDouglasPeucker(bent, 1)).toHaveLength(3);
    expect(simplifyDouglasPeucker(bent, 5)).toHaveLength(2);
  });

  it('honours its own deviation bound on every chord it draws', () => {
    // The guarantee is per chord: every discarded point is within the tolerance
    // of the chord spanning it. Checked against the kept indices directly.
    const points = track(2, 500);
    for (const tolerance of [0.5, 2, 8, 30]) {
      const indices = douglasPeuckerIndices(points, tolerance);
      for (let k = 1; k < indices.length; k += 1) {
        const from = indices[k - 1] as number;
        const to = indices[k] as number;
        const chord = segment(points[from] as Vec2, points[to] as Vec2);
        for (let i = from + 1; i < to; i += 1) {
          expect(distanceToLine(chord, points[i] as Vec2)).toBeLessThanOrEqual(tolerance + 1e-9);
        }
      }
    }
  });

  it('keeps fewer points as the tolerance grows', () => {
    const points = track(3, 800);
    let previous = points.length + 1;
    for (const tolerance of [0.1, 0.5, 2, 5, 20, 100, 1000]) {
      const kept = simplifyDouglasPeucker(points, tolerance).length;
      expect(kept).toBeLessThanOrEqual(previous);
      previous = kept;
    }
    expect(previous).toBe(2);
  });

  it('keeps everything at a tolerance of zero, up to collinear runs', () => {
    const points = track(4, 100);
    expect(simplifyDouglasPeucker(points, 0)).toHaveLength(points.length);
  });

  it('never lengthens the polyline', () => {
    const points = track(5, 400);
    for (const tolerance of [0.5, 3, 25]) {
      expect(polylineLength(simplifyDouglasPeucker(points, tolerance))).toBeLessThanOrEqual(
        polylineLength(points) + 1e-6,
      );
    }
  });

  it('returns the input unchanged when there is nothing to drop', () => {
    expect(simplifyDouglasPeucker([], 1)).toHaveLength(0);
    expect(simplifyDouglasPeucker([vec2(1, 1)], 1)).toHaveLength(1);
    expect(simplifyDouglasPeucker([vec2(1, 1), vec2(2, 2)], 1)).toHaveLength(2);
  });

  it('refuses a negative or non-finite tolerance', () => {
    for (const bad of [-1, Number.NaN, Infinity]) {
      try {
        simplifyDouglasPeucker(straight, bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('reports indices that select exactly the kept points', () => {
    const points = track(6, 300);
    const indices = douglasPeuckerIndices(points, 3);
    const kept = simplifyDouglasPeucker(points, 3);
    expect(indices).toHaveLength(kept.length);
    for (let i = 0; i < indices.length; i += 1) {
      expect(points[indices[i] as number]).toBe(kept[i]);
    }
  });

  it('reports strictly increasing indices', () => {
    const indices = douglasPeuckerIndices(track(7, 400), 4);
    for (let i = 1; i < indices.length; i += 1) {
      expect(indices[i] as number).toBeGreaterThan(indices[i - 1] as number);
    }
  });

  it('handles a polyline with repeated points', () => {
    const points = [vec2(0, 0), vec2(0, 0), vec2(5, 0), vec2(5, 0), vec2(10, 0)];
    expect(simplifyDouglasPeucker(points, 0.5)).toHaveLength(2);
  });
});

describe('simplifyVisvalingam', () => {
  it('hits the requested vertex count exactly', () => {
    const points = track(11, 400);
    for (const count of [2, 3, 10, 57, 200]) {
      expect(simplifyVisvalingam(points, count)).toHaveLength(count);
    }
  });

  it('keeps both endpoints whatever the budget', () => {
    const points = track(12, 300);
    for (const count of [2, 5, 40]) {
      const kept = simplifyVisvalingam(points, count);
      expect(vecClose(kept[0] as Vec2, points[0] as Vec2, 1e-12)).toBe(true);
      expect(
        vecClose(kept[kept.length - 1] as Vec2, points[points.length - 1] as Vec2, 1e-12),
      ).toBe(true);
    }
  });

  it('keeps the results nested as the budget shrinks', () => {
    // Every point a coarse simplification keeps must also survive a finer one.
    const points = track(13, 250);
    const budgets = [200, 120, 60, 30, 12, 5, 2];
    for (let i = 1; i < budgets.length; i += 1) {
      const finer = new Set(simplifyVisvalingam(points, budgets[i - 1] as number));
      for (const point of simplifyVisvalingam(points, budgets[i] as number)) {
        expect(finer.has(point)).toBe(true);
      }
    }
  });

  it('returns the input when the budget is not binding', () => {
    const points = track(14, 20);
    expect(simplifyVisvalingam(points, 20)).toHaveLength(20);
    expect(simplifyVisvalingam(points, 500)).toHaveLength(20);
  });

  it('drops the flattest vertex first', () => {
    // The middle point of the straight run has zero effective area; the corner
    // has a large one.
    const points = [vec2(0, 0), vec2(5, 0), vec2(10, 0), vec2(10, 10)];
    const kept = simplifyVisvalingam(points, 3);
    expect(kept.map((p) => `${p.x},${p.y}`)).toEqual(['0,0', '10,0', '10,10']);
  });

  it('refuses a budget below two or a non-integer one', () => {
    for (const bad of [1, 0, -3, 2.5, Number.NaN]) {
      try {
        simplifyVisvalingam(track(15, 50), bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('preserves the order of the surviving points', () => {
    const points = track(16, 200);
    const kept = simplifyVisvalingam(points, 40);
    let cursor = -1;
    for (const point of kept) {
      const at = points.indexOf(point);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
  });
});

describe('visvalingamWeights', () => {
  it('gives the endpoints an infinite weight', () => {
    const weights = visvalingamWeights(track(21, 100));
    expect(weights[0]).toBe(Infinity);
    expect(weights[weights.length - 1]).toBe(Infinity);
  });

  it('reproduces the direct simplification for any budget', () => {
    const points = track(22, 180);
    const weights = visvalingamWeights(points);
    for (const count of [3, 9, 40, 100]) {
      const byWeight = points
        .map((point, index) => ({ point, weight: weights[index] as number, index }))
        .sort((a, b) => b.weight - a.weight || a.index - b.index)
        .slice(0, count)
        .sort((a, b) => a.index - b.index)
        .map((entry) => entry.point);
      expect(byWeight).toEqual(simplifyVisvalingam(points, count));
    }
  });

  it('gives a collinear vertex no weight at all', () => {
    const weights = visvalingamWeights([vec2(0, 0), vec2(5, 0), vec2(10, 0), vec2(10, 10)]);
    expect(weights[1]).toBeCloseTo(0, 12);
  });

  it('handles a polyline too short to have an interior', () => {
    expect(visvalingamWeights([vec2(0, 0), vec2(1, 1)])).toEqual([Infinity, Infinity]);
    expect(visvalingamWeights([])).toEqual([]);
  });
});

describe('simplifyRing', () => {
  it('leaves a ring with three or fewer points alone', () => {
    const triangle = [vec2(0, 0), vec2(4, 0), vec2(0, 3)];
    expect(simplifyRing(triangle, 100)).toHaveLength(3);
  });

  it('keeps a ring closable by never dropping below three points', () => {
    const circle = Array.from({ length: 64 }, (_, i) =>
      vec2(10 * Math.cos((2 * Math.PI * i) / 64), 10 * Math.sin((2 * Math.PI * i) / 64)),
    );
    for (const tolerance of [0.01, 1, 5, 500]) {
      expect(simplifyRing(circle, tolerance).length).toBeGreaterThanOrEqual(3);
    }
  });

  it('loses area as the tolerance grows, but keeps the shape recognisable', () => {
    const circle = Array.from({ length: 256 }, (_, i) =>
      vec2(20 * Math.cos((2 * Math.PI * i) / 256), 20 * Math.sin((2 * Math.PI * i) / 256)),
    );
    const full = ringArea(circle);
    const coarse = ringArea(simplifyRing(circle, 1));
    expect(coarse).toBeLessThan(full);
    expect(coarse / full).toBeGreaterThan(0.9);
  });

  it('accepts a closed ring and returns it open', () => {
    const closed = [vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10), vec2(0, 0)];
    expect(simplifyRing(closed, 0.1)).toHaveLength(4);
  });
});

describe('simplificationError', () => {
  it('is zero when nothing was dropped', () => {
    const points = track(31, 60);
    expect(simplificationError(points, points)).toBeCloseTo(0, 12);
  });

  it('grows with the tolerance', () => {
    const points = track(32, 600);
    let previous = -1;
    for (const tolerance of [0.5, 2, 10, 40]) {
      const error = simplificationError(points, simplifyDouglasPeucker(points, tolerance));
      expect(error).toBeGreaterThanOrEqual(previous);
      previous = error;
    }
  });

  it('measures nothing against a degenerate result', () => {
    expect(simplificationError(track(33, 20), [vec2(0, 0)])).toBe(0);
    expect(simplificationError([], [vec2(0, 0), vec2(1, 1)])).toBe(0);
  });

  it('finds the offset of a single displaced point', () => {
    const original = [vec2(0, 0), vec2(5, 3), vec2(10, 0)];
    expect(simplificationError(original, [vec2(0, 0), vec2(10, 0)])).toBeCloseTo(3, 9);
  });
});
