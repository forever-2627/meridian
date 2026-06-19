import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  convexHull,
  hullArea,
  hullBox,
  hullDiameter,
  minimumAreaRectangle,
  pointInConvexRing,
} from './hull.js';
import {
  boxArea,
  boxContainsPoint,
  pointInRing,
  ringArea,
  signedRingArea,
  type Ring,
} from './polygon.js';
import { collinear, distance, vec2, type Vec2 } from './vector.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function cloud(seed: number, count: number, span = 100): Vec2[] {
  const next = lcg(seed);
  return Array.from({ length: count }, () => vec2((next() - 0.5) * span, (next() - 0.5) * span));
}

/** The hull found by brute force: an edge is a hull edge if every point is on one side. */
function bruteForceHullSize(points: readonly Vec2[]): number {
  const kept = new Set<Vec2>();
  for (let i = 0; i < points.length; i += 1) {
    for (let j = 0; j < points.length; j += 1) {
      if (i === j) continue;
      const a = points[i] as Vec2;
      const b = points[j] as Vec2;
      let allLeft = true;
      for (const p of points) {
        const side = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
        if (side < -1e-9) {
          allLeft = false;
          break;
        }
      }
      if (allLeft) {
        kept.add(a);
        kept.add(b);
      }
    }
  }
  return kept.size;
}

describe('convexHull', () => {
  it('returns a counter-clockwise ring', () => {
    for (const seed of [401, 402, 403]) {
      expect(signedRingArea(convexHull(cloud(seed, 60)))).toBeGreaterThan(0);
    }
  });

  it('contains every input point', () => {
    for (const seed of [411, 412, 413]) {
      const points = cloud(seed, 200);
      const hull = convexHull(points);
      for (const point of points) expect(pointInConvexRing(hull, point)).toBe(true);
    }
  });

  it('keeps only input points', () => {
    const points = cloud(421, 120);
    const keys = new Set(points.map((p) => `${p.x},${p.y}`));
    for (const point of convexHull(points)) {
      expect(keys.has(`${point.x},${point.y}`)).toBe(true);
    }
  });

  it('agrees with a brute-force hull on its vertex count', () => {
    for (const seed of [431, 432, 433, 434]) {
      const points = cloud(seed, 40);
      expect(convexHull(points)).toHaveLength(bruteForceHullSize(points));
    }
  });

  it('reduces a square with an interior point to the square', () => {
    const hull = convexHull([
      vec2(0, 0),
      vec2(10, 0),
      vec2(10, 10),
      vec2(0, 10),
      vec2(5, 5),
      vec2(3, 7),
    ]);
    expect(hull).toHaveLength(4);
    expect(ringArea(hull)).toBeCloseTo(100, 9);
  });

  it('drops a point lying on an edge', () => {
    const hull = convexHull([vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10), vec2(5, 0)]);
    expect(hull).toHaveLength(4);
  });

  it('leaves no three vertices collinear', () => {
    for (const seed of [441, 442]) {
      const hull = convexHull(cloud(seed, 300));
      for (let i = 0; i < hull.length; i += 1) {
        const a = hull[i] as Vec2;
        const b = hull[(i + 1) % hull.length] as Vec2;
        const c = hull[(i + 2) % hull.length] as Vec2;
        expect(collinear(a, b, c)).toBe(false);
      }
    }
  });

  it('handles a degenerate input without complaint', () => {
    expect(convexHull([])).toHaveLength(0);
    expect(convexHull([vec2(1, 1)])).toHaveLength(1);
    expect(convexHull([vec2(1, 1), vec2(1, 1)])).toHaveLength(1);
    expect(convexHull([vec2(0, 0), vec2(2, 2)])).toHaveLength(2);
  });

  it('returns the endpoints of a set of collinear points', () => {
    const line = Array.from({ length: 20 }, (_, i) => vec2(i, 2 * i));
    expect(convexHull(line)).toHaveLength(2);
  });

  it('does not depend on the order of the input', () => {
    const points = cloud(451, 150);
    const next = lcg(452);
    const shuffled = [...points].sort(() => next() - 0.5);
    const a = convexHull(points).map((p) => `${p.x},${p.y}`);
    const b = convexHull(shuffled).map((p) => `${p.x},${p.y}`);
    expect(new Set(b)).toEqual(new Set(a));
  });

  it('is idempotent', () => {
    const hull = convexHull(cloud(461, 200));
    expect(convexHull(hull)).toHaveLength(hull.length);
  });

  it('encloses at least as much area as it started with', () => {
    const points = cloud(471, 80);
    expect(hullArea(convexHull(points))).toBeGreaterThan(0);
    expect(hullArea(convexHull(points))).toBeGreaterThanOrEqual(ringArea(points) - 1e-6);
  });
});

describe('hullDiameter', () => {
  it('agrees with a brute-force search over all pairs', () => {
    for (const seed of [501, 502, 503, 504, 505]) {
      const points = cloud(seed, 120);
      const hull = convexHull(points);
      let best = 0;
      for (let i = 0; i < points.length; i += 1) {
        for (let j = i + 1; j < points.length; j += 1) {
          best = Math.max(best, distance(points[i] as Vec2, points[j] as Vec2));
        }
      }
      expect(hullDiameter(hull).length).toBeCloseTo(best, 9);
    }
  });

  it('reports two vertices that really are that far apart', () => {
    const hull = convexHull(cloud(511, 90));
    const found = hullDiameter(hull);
    expect(distance(found.a, found.b)).toBeCloseTo(found.length, 9);
  });

  it('measures the diagonal of a square', () => {
    const hull: Ring = [vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10)];
    expect(hullDiameter(hull).length).toBeCloseTo(Math.hypot(10, 10), 9);
  });

  it('measures the diameter of a circle', () => {
    const circle = Array.from({ length: 512 }, (_, i) =>
      vec2(20 * Math.cos((2 * Math.PI * i) / 512), 20 * Math.sin((2 * Math.PI * i) / 512)),
    );
    expect(hullDiameter(convexHull(circle)).length).toBeCloseTo(40, 3);
  });

  it('handles one and two points', () => {
    expect(hullDiameter([vec2(3, 3)]).length).toBe(0);
    expect(hullDiameter([vec2(0, 0), vec2(3, 4)]).length).toBeCloseTo(5, 12);
  });

  it('refuses an empty hull', () => {
    try {
      hullDiameter([]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });
});

describe('minimumAreaRectangle', () => {
  it('finds the square itself for a square', () => {
    const hull: Ring = [vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10)];
    const rect = minimumAreaRectangle(hull);
    expect(rect.area).toBeCloseTo(100, 9);
    expect(ringArea(rect.corners)).toBeCloseTo(100, 9);
  });

  it('beats the axis-aligned box for a rotated rectangle', () => {
    const angle = 0.4;
    const corners = [vec2(0, 0), vec2(20, 0), vec2(20, 5), vec2(0, 5)].map((p) =>
      vec2(
        p.x * Math.cos(angle) - p.y * Math.sin(angle),
        p.x * Math.sin(angle) + p.y * Math.cos(angle),
      ),
    );
    const hull = convexHull(corners);
    expect(minimumAreaRectangle(hull).area).toBeCloseTo(100, 6);
    expect(boxArea(hullBox(hull))).toBeGreaterThan(120);
  });

  it('encloses every hull vertex', () => {
    for (const seed of [521, 522, 523]) {
      const hull = convexHull(cloud(seed, 100));
      const rect = minimumAreaRectangle(hull);
      for (const point of hull) expect(pointInConvexRing(rect.corners, point)).toBe(true);
    }
  });

  it('never exceeds the axis-aligned box', () => {
    for (const seed of [531, 532, 533, 534]) {
      const hull = convexHull(cloud(seed, 150));
      expect(minimumAreaRectangle(hull).area).toBeLessThanOrEqual(boxArea(hullBox(hull)) + 1e-6);
    }
  });

  it('never falls below the hull it encloses', () => {
    for (const seed of [541, 542, 543]) {
      const hull = convexHull(cloud(seed, 150));
      expect(minimumAreaRectangle(hull).area).toBeGreaterThanOrEqual(hullArea(hull) - 1e-6);
    }
  });

  it('reports extents whose product is the area', () => {
    for (const seed of [551, 552]) {
      const rect = minimumAreaRectangle(convexHull(cloud(seed, 80)));
      expect(rect.width * rect.height).toBeCloseTo(rect.area, 6);
    }
  });

  it('lists its corners counter-clockwise', () => {
    const rect = minimumAreaRectangle(convexHull(cloud(561, 60)));
    expect(signedRingArea(rect.corners)).toBeGreaterThan(0);
  });

  it('is never beaten by a rectangle at an angle no hull edge takes', () => {
    // The theorem this rests on is that a minimum-area enclosing rectangle has
    // a side flush with a hull edge. Sweeping every angle can therefore match
    // the answer but never beat it — and only comes close, because the minimum
    // is a narrow trough that a grid of angles is unlikely to land in.
    const hull = convexHull(cloud(571, 60));
    const steps = 200000;
    let best = Infinity;
    for (let step = 0; step < steps; step += 1) {
      const angle = (Math.PI * step) / steps;
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const p of hull) {
        const a = p.x * ux + p.y * uy;
        const b = -p.x * uy + p.y * ux;
        minA = Math.min(minA, a);
        maxA = Math.max(maxA, a);
        minB = Math.min(minB, b);
        maxB = Math.max(maxB, b);
      }
      best = Math.min(best, (maxA - minA) * (maxB - minB));
    }
    const found = minimumAreaRectangle(hull).area;
    expect(found).toBeLessThanOrEqual(best + 1e-9);
    expect(best / found).toBeLessThan(1.0001);
  });

  it('handles a degenerate hull', () => {
    expect(minimumAreaRectangle([vec2(2, 2)]).area).toBe(0);
    expect(minimumAreaRectangle([vec2(0, 0), vec2(3, 4)]).width).toBeCloseTo(5, 12);
  });

  it('refuses an empty hull', () => {
    try {
      minimumAreaRectangle([]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });
});

describe('hullBox', () => {
  it('contains every hull vertex', () => {
    const hull = convexHull(cloud(581, 200));
    const box = hullBox(hull);
    for (const point of hull) expect(boxContainsPoint(box, point)).toBe(true);
  });

  it('refuses an empty hull', () => {
    try {
      hullBox([]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });
});

describe('pointInConvexRing', () => {
  it('agrees with the general crossing-number test', () => {
    const next = lcg(591);
    const hull = convexHull(cloud(592, 60));
    for (let i = 0; i < 800; i += 1) {
      const p = vec2((next() - 0.5) * 140, (next() - 0.5) * 140);
      // Points within a whisker of the boundary are decided by different
      // tolerances in the two tests, so they are not compared.
      if (Math.abs(hullArea(hull)) === 0) continue;
      const general = pointInRing(hull, p);
      const convexTest = pointInConvexRing(hull, p);
      if (general !== convexTest) {
        expect(Math.min(...hull.map((v) => distance(v, p)))).toBeLessThan(1e-6);
      }
    }
  });

  it('accepts a point on the boundary', () => {
    const hull: Ring = [vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10)];
    expect(pointInConvexRing(hull, vec2(5, 0))).toBe(true);
    expect(pointInConvexRing(hull, vec2(0, 0))).toBe(true);
  });

  it('rejects a point outside', () => {
    const hull: Ring = [vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10)];
    expect(pointInConvexRing(hull, vec2(11, 5))).toBe(false);
  });

  it('handles degenerate hulls', () => {
    expect(pointInConvexRing([], vec2(0, 0))).toBe(false);
    expect(pointInConvexRing([vec2(1, 1)], vec2(1, 1))).toBe(true);
    expect(pointInConvexRing([vec2(1, 1)], vec2(2, 1))).toBe(false);
  });
});
