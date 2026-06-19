import { describe, expect, it } from 'vitest';
import {
  OUTCODE_ABOVE,
  OUTCODE_BELOW,
  OUTCODE_INSIDE,
  OUTCODE_LEFT,
  OUTCODE_RIGHT,
  boxInsideRing,
  clipPolygonRingsToBox,
  clipPolylineToBox,
  clipRingToBox,
  clipSegmentToBox,
  outcode,
  segmentIntersectsBox,
} from './clip.js';
import { boxContainsPoint, planeBox, pointInRing, ringArea, type Ring } from './polygon.js';
import { polylineLength, segment, segmentLength } from './segment.js';
import { vec2, vecClose, type Vec2 } from './vector.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const box = planeBox(0, 0, 10, 10);

/**
 * A simple ring through the given points: sorting by angle about the centroid
 * makes the result star-shaped, and a star-shaped ring never crosses itself.
 * Sutherland-Hodgman is only defined on simple rings, and a shuffled point
 * list is very rarely one.
 */
function simpleRing(points: readonly Vec2[]): Ring {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  return [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
}

describe('outcode', () => {
  it('reads zero for a point inside', () => {
    expect(outcode(box, vec2(5, 5))).toBe(OUTCODE_INSIDE);
  });

  it('reads zero on the boundary', () => {
    expect(outcode(box, vec2(0, 5))).toBe(OUTCODE_INSIDE);
    expect(outcode(box, vec2(10, 10))).toBe(OUTCODE_INSIDE);
  });

  it('names each side it is beyond', () => {
    expect(outcode(box, vec2(-1, 5))).toBe(OUTCODE_LEFT);
    expect(outcode(box, vec2(11, 5))).toBe(OUTCODE_RIGHT);
    expect(outcode(box, vec2(5, -1))).toBe(OUTCODE_BELOW);
    expect(outcode(box, vec2(5, 11))).toBe(OUTCODE_ABOVE);
  });

  it('combines two sides in a corner', () => {
    expect(outcode(box, vec2(-1, -1))).toBe(OUTCODE_LEFT | OUTCODE_BELOW);
    expect(outcode(box, vec2(11, 11))).toBe(OUTCODE_RIGHT | OUTCODE_ABOVE);
  });

  it('agrees with the containment test', () => {
    const next = lcg(301);
    for (let i = 0; i < 500; i += 1) {
      const point = vec2((next() - 0.2) * 16, (next() - 0.2) * 16);
      expect(outcode(box, point) === 0).toBe(boxContainsPoint(box, point));
    }
  });
});

describe('clipSegmentToBox', () => {
  it('keeps a segment wholly inside untouched', () => {
    const s = segment(vec2(2, 2), vec2(8, 8));
    const clipped = clipSegmentToBox(s, box);
    expect(clipped).not.toBeNull();
    expect(vecClose(clipped!.a, s.a, 1e-12)).toBe(true);
    expect(vecClose(clipped!.b, s.b, 1e-12)).toBe(true);
  });

  it('rejects a segment wholly outside on one side', () => {
    expect(clipSegmentToBox(segment(vec2(-5, 2), vec2(-1, 8)), box)).toBeNull();
    expect(clipSegmentToBox(segment(vec2(2, 15), vec2(8, 20)), box)).toBeNull();
  });

  it('rejects a segment that misses the box diagonally', () => {
    // Beyond the left of the box for one end and below it for the other, but
    // never sharing a bit, so the trivial rejection does not fire.
    expect(clipSegmentToBox(segment(vec2(-5, 2), vec2(2, -5)), box)).toBeNull();
  });

  it('trims a segment entering from the left', () => {
    const clipped = clipSegmentToBox(segment(vec2(-5, 5), vec2(5, 5)), box);
    expect(vecClose(clipped!.a, vec2(0, 5), 1e-9)).toBe(true);
    expect(vecClose(clipped!.b, vec2(5, 5), 1e-9)).toBe(true);
  });

  it('trims both ends of a segment crossing right through', () => {
    const clipped = clipSegmentToBox(segment(vec2(-5, 5), vec2(15, 5)), box);
    expect(segmentLength(clipped!)).toBeCloseTo(10, 9);
  });

  it('keeps a corner-to-corner diagonal whole', () => {
    const clipped = clipSegmentToBox(segment(vec2(-10, -10), vec2(20, 20)), box);
    expect(vecClose(clipped!.a, vec2(0, 0), 1e-9)).toBe(true);
    expect(vecClose(clipped!.b, vec2(10, 10), 1e-9)).toBe(true);
  });

  it('accepts a segment that only grazes an edge', () => {
    const clipped = clipSegmentToBox(segment(vec2(-5, 0), vec2(5, 0)), box);
    expect(clipped).not.toBeNull();
    expect(segmentLength(clipped!)).toBeCloseTo(5, 9);
  });

  it('never lengthens a segment', () => {
    const next = lcg(311);
    for (let i = 0; i < 1000; i += 1) {
      const s = segment(
        vec2((next() - 0.3) * 24, (next() - 0.3) * 24),
        vec2((next() - 0.3) * 24, (next() - 0.3) * 24),
      );
      const clipped = clipSegmentToBox(s, box);
      if (clipped === null) continue;
      expect(segmentLength(clipped)).toBeLessThanOrEqual(segmentLength(s) + 1e-9);
    }
  });

  it('leaves both surviving ends inside the box', () => {
    const next = lcg(312);
    for (let i = 0; i < 1000; i += 1) {
      const s = segment(
        vec2((next() - 0.3) * 24, (next() - 0.3) * 24),
        vec2((next() - 0.3) * 24, (next() - 0.3) * 24),
      );
      const clipped = clipSegmentToBox(s, box);
      if (clipped === null) continue;
      expect(outcode(box, clipped.a)).toBe(0);
      expect(outcode(box, clipped.b)).toBe(0);
    }
  });

  it('agrees with a sampled test of whether any part is inside', () => {
    const next = lcg(313);
    for (let i = 0; i < 400; i += 1) {
      const a = vec2((next() - 0.3) * 24, (next() - 0.3) * 24);
      const b = vec2((next() - 0.3) * 24, (next() - 0.3) * 24);
      let sampledHit = false;
      for (let k = 0; k <= 4000; k += 1) {
        const t = k / 4000;
        if (boxContainsPoint(box, vec2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t))) {
          sampledHit = true;
          break;
        }
      }
      if (sampledHit) expect(segmentIntersectsBox(segment(a, b), box)).toBe(true);
    }
  });

  it('handles a degenerate segment as the point it is', () => {
    expect(clipSegmentToBox(segment(vec2(5, 5), vec2(5, 5)), box)).not.toBeNull();
    expect(clipSegmentToBox(segment(vec2(50, 5), vec2(50, 5)), box)).toBeNull();
  });
});

describe('clipPolylineToBox', () => {
  it('returns one run for a line crossing straight through', () => {
    const runs = clipPolylineToBox([vec2(-5, 5), vec2(15, 5)], box);
    expect(runs).toHaveLength(1);
    expect(polylineLength(runs[0] as Vec2[])).toBeCloseTo(10, 9);
  });

  it('splits into separate runs where the line leaves and returns', () => {
    const runs = clipPolylineToBox(
      [vec2(-5, 5), vec2(5, 5), vec2(5, 15), vec2(8, 15), vec2(8, 5), vec2(15, 5)],
      box,
    );
    expect(runs).toHaveLength(2);
  });

  it('returns nothing for a line that misses entirely', () => {
    expect(clipPolylineToBox([vec2(-5, -5), vec2(-2, -8)], box)).toHaveLength(0);
  });

  it('keeps every emitted point inside the box', () => {
    const next = lcg(321);
    const points = Array.from({ length: 60 }, () => vec2((next() - 0.3) * 24, (next() - 0.3) * 24));
    for (const run of clipPolylineToBox(points, box)) {
      for (const point of run) expect(outcode(box, point)).toBe(0);
    }
  });

  it('never emits more length than the original', () => {
    const next = lcg(322);
    const points = Array.from({ length: 200 }, () =>
      vec2((next() - 0.3) * 24, (next() - 0.3) * 24),
    );
    const kept = clipPolylineToBox(points, box).reduce((sum, run) => sum + polylineLength(run), 0);
    expect(kept).toBeLessThanOrEqual(polylineLength(points) + 1e-6);
  });

  it('handles a single point', () => {
    expect(clipPolylineToBox([vec2(5, 5)], box)).toHaveLength(1);
    expect(clipPolylineToBox([vec2(50, 5)], box)).toHaveLength(0);
    expect(clipPolylineToBox([], box)).toHaveLength(0);
  });
});

describe('clipRingToBox', () => {
  it('leaves a ring wholly inside alone', () => {
    const ring: Ring = [vec2(2, 2), vec2(8, 2), vec2(8, 8), vec2(2, 8)];
    expect(ringArea(clipRingToBox(ring, box))).toBeCloseTo(36, 9);
  });

  it('returns nothing for a ring wholly outside', () => {
    const ring: Ring = [vec2(20, 20), vec2(30, 20), vec2(30, 30)];
    expect(clipRingToBox(ring, box)).toHaveLength(0);
  });

  it('cuts a ring straddling one side', () => {
    const ring: Ring = [vec2(5, 5), vec2(20, 5), vec2(20, 8), vec2(5, 8)];
    expect(ringArea(clipRingToBox(ring, box))).toBeCloseTo(15, 9);
  });

  it('reduces a ring enclosing the box to the box itself', () => {
    const ring: Ring = [vec2(-50, -50), vec2(50, -50), vec2(50, 50), vec2(-50, 50)];
    expect(ringArea(clipRingToBox(ring, box))).toBeCloseTo(100, 9);
  });

  it('never grows the area', () => {
    const next = lcg(331);
    for (let i = 0; i < 200; i += 1) {
      const ring = simpleRing(
        Array.from({ length: 3 + Math.floor(next() * 5) }, () =>
          vec2((next() - 0.3) * 24, (next() - 0.3) * 24),
        ),
      );
      const clipped = clipRingToBox(ring, box);
      if (clipped.length < 3) continue;
      expect(ringArea(clipped)).toBeLessThanOrEqual(ringArea(ring) + 1e-6);
    }
  });

  it('leaves every emitted vertex inside the box', () => {
    const next = lcg(332);
    for (let i = 0; i < 200; i += 1) {
      const ring = simpleRing(
        Array.from({ length: 3 + Math.floor(next() * 6) }, () =>
          vec2((next() - 0.3) * 24, (next() - 0.3) * 24),
        ),
      );
      for (const point of clipRingToBox(ring, box)) {
        expect(point.x).toBeGreaterThanOrEqual(box.minX - 1e-9);
        expect(point.x).toBeLessThanOrEqual(box.maxX + 1e-9);
        expect(point.y).toBeGreaterThanOrEqual(box.minY - 1e-9);
        expect(point.y).toBeLessThanOrEqual(box.maxY + 1e-9);
      }
    }
  });

  it('keeps the points that were already inside', () => {
    const next = lcg(333);
    const convex: Ring = [vec2(-5, 3), vec2(15, 3), vec2(15, 7), vec2(-5, 7)];
    const clipped = clipRingToBox(convex, box);
    for (let i = 0; i < 300; i += 1) {
      const p = vec2(next() * 10, next() * 10);
      if (pointInRing(convex, p) && boxContainsPoint(box, p)) {
        expect(pointInRing(clipped, p)).toBe(true);
      }
    }
  });

  it('preserves the winding of the input', () => {
    const clockwise: Ring = [vec2(-5, -5), vec2(-5, 15), vec2(15, 15), vec2(15, -5)];
    const clipped = clipRingToBox(clockwise, box);
    expect(ringArea(clipped)).toBeCloseTo(100, 9);
  });

  it('accepts a closed ring', () => {
    const closed: Ring = [vec2(2, 2), vec2(8, 2), vec2(8, 8), vec2(2, 8), vec2(2, 2)];
    expect(ringArea(clipRingToBox(closed, box))).toBeCloseTo(36, 9);
  });
});

describe('boxInsideRing', () => {
  it('accepts a box swallowed by the ring', () => {
    expect(boxInsideRing(box, [vec2(-50, -50), vec2(50, -50), vec2(50, 50), vec2(-50, 50)])).toBe(
      true,
    );
  });

  it('rejects a box the ring misses', () => {
    expect(boxInsideRing(box, [vec2(50, 50), vec2(60, 50), vec2(60, 60)])).toBe(false);
  });
});

describe('clipPolygonRingsToBox', () => {
  it('clips the outer ring and keeps a hole that survives', () => {
    const outer: Ring = [vec2(-5, -5), vec2(15, -5), vec2(15, 15), vec2(-5, 15)];
    const hole: Ring = [vec2(3, 3), vec2(3, 7), vec2(7, 7), vec2(7, 3)];
    const result = clipPolygonRingsToBox(outer, [hole], box);
    expect(ringArea(result.outer)).toBeCloseTo(100, 9);
    expect(result.holes).toHaveLength(1);
    expect(ringArea(result.holes[0] as Ring)).toBeCloseTo(16, 9);
  });

  it('drops a hole that falls outside the box', () => {
    const outer: Ring = [vec2(-5, -5), vec2(15, -5), vec2(15, 15), vec2(-5, 15)];
    const hole: Ring = [vec2(12, 12), vec2(14, 12), vec2(14, 14)];
    expect(clipPolygonRingsToBox(outer, [hole], box).holes).toHaveLength(0);
  });

  it('returns nothing at all when the outer ring does not survive', () => {
    const outer: Ring = [vec2(30, 30), vec2(40, 30), vec2(40, 40)];
    const result = clipPolygonRingsToBox(outer, [], box);
    expect(result.outer).toHaveLength(0);
    expect(result.holes).toHaveLength(0);
  });
});
