import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  closestPointOnSegment,
  distanceToLine,
  distanceToSegment,
  offsetSegment,
  pointAlongPolyline,
  pointAt,
  polylineLength,
  projectOntoPolyline,
  segment,
  segmentContainsPoint,
  segmentDistance,
  segmentIntersection,
  segmentLength,
  segmentVector,
  segmentsIntersect,
  splitPolylineAt,
} from './segment.js';
import { distance, length, vec2, vecClose, type Vec2 } from './vector.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randomVec(next: () => number, span = 200): Vec2 {
  return vec2((next() - 0.5) * span, (next() - 0.5) * span);
}

/**
 * The distance from a point to a segment, found by sampling the segment
 * densely. Slow, and independent of the closed form under test.
 */
function sampledDistance(a: Vec2, b: Vec2, point: Vec2, samples = 20000): number {
  let best = Infinity;
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const d = distance(vec2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t), point);
    if (d < best) best = d;
  }
  return best;
}

describe('segment basics', () => {
  it('measures its length as the distance between its ends', () => {
    expect(segmentLength(segment(vec2(0, 0), vec2(3, 4)))).toBeCloseTo(5, 12);
  });

  it('measures a degenerate segment as zero', () => {
    expect(segmentLength(segment(vec2(7, 7), vec2(7, 7)))).toBe(0);
  });

  it('exposes its direction as the difference of its ends', () => {
    const v = segmentVector(segment(vec2(1, 2), vec2(5, 9)));
    expect(v.x).toBe(4);
    expect(v.y).toBe(7);
  });

  it('places a parameter beyond the ends when asked', () => {
    const s = segment(vec2(0, 0), vec2(10, 0));
    expect(pointAt(s, 2).x).toBeCloseTo(20, 12);
    expect(pointAt(s, -0.5).x).toBeCloseTo(-5, 12);
  });
});

describe('closestPointOnSegment', () => {
  it('agrees with a dense sampling of the segment', () => {
    const next = lcg(101);
    for (let i = 0; i < 40; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const p = randomVec(next);
      const found = closestPointOnSegment(segment(a, b), p);
      expect(found.distance).toBeLessThanOrEqual(sampledDistance(a, b, p) + 1e-6);
      expect(found.distance).toBeCloseTo(sampledDistance(a, b, p), 4);
    }
  });

  it('keeps its parameter inside the unit interval', () => {
    const next = lcg(102);
    for (let i = 0; i < 300; i += 1) {
      const found = closestPointOnSegment(
        segment(randomVec(next), randomVec(next)),
        randomVec(next),
      );
      expect(found.t).toBeGreaterThanOrEqual(0);
      expect(found.t).toBeLessThanOrEqual(1);
    }
  });

  it('places the foot consistently with its parameter', () => {
    const next = lcg(103);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const found = closestPointOnSegment(segment(a, b), randomVec(next));
      expect(vecClose(found.point, pointAt(segment(a, b), found.t), 1e-9)).toBe(true);
    }
  });

  it('collapses a zero-length segment to its own point', () => {
    const s = segment(vec2(4, 4), vec2(4, 4));
    const found = closestPointOnSegment(s, vec2(10, 4));
    expect(found.t).toBe(0);
    expect(found.distance).toBeCloseTo(6, 12);
    expect(vecClose(found.point, vec2(4, 4))).toBe(true);
  });

  it('clamps to the near end for a point beyond the segment', () => {
    const s = segment(vec2(0, 0), vec2(10, 0));
    expect(closestPointOnSegment(s, vec2(-5, 0)).t).toBe(0);
    expect(closestPointOnSegment(s, vec2(15, 0)).t).toBe(1);
  });
});

describe('distance to the infinite line', () => {
  it('never exceeds the distance to the segment', () => {
    const next = lcg(111);
    for (let i = 0; i < 300; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const p = randomVec(next);
      expect(distanceToLine(segment(a, b), p)).toBeLessThanOrEqual(
        distanceToSegment(segment(a, b), p) + 1e-9,
      );
    }
  });

  it('agrees with the segment distance when the foot lands inside', () => {
    const s = segment(vec2(0, 0), vec2(10, 0));
    expect(distanceToLine(s, vec2(4, 3))).toBeCloseTo(3, 12);
    expect(distanceToSegment(s, vec2(4, 3))).toBeCloseTo(3, 12);
  });

  it('disagrees with it beyond the end', () => {
    const s = segment(vec2(0, 0), vec2(10, 0));
    expect(distanceToLine(s, vec2(20, 3))).toBeCloseTo(3, 12);
    expect(distanceToSegment(s, vec2(20, 3))).toBeCloseTo(Math.hypot(10, 3), 12);
  });

  it('falls back to the point for a degenerate segment', () => {
    expect(distanceToLine(segment(vec2(1, 1), vec2(1, 1)), vec2(1, 5))).toBeCloseTo(4, 12);
  });
});

describe('segmentIntersection', () => {
  it('finds a proper crossing', () => {
    const result = segmentIntersection(
      segment(vec2(0, 0), vec2(10, 10)),
      segment(vec2(0, 10), vec2(10, 0)),
    );
    expect(result.kind).toBe('point');
    expect(vecClose(result.point as Vec2, vec2(5, 5), 1e-9)).toBe(true);
  });

  it('separates a shared endpoint from a crossing', () => {
    const result = segmentIntersection(
      segment(vec2(0, 0), vec2(10, 0)),
      segment(vec2(10, 0), vec2(10, 10)),
    );
    expect(result.kind).toBe('touching');
    expect(vecClose(result.point as Vec2, vec2(10, 0), 1e-9)).toBe(true);
  });

  it('calls a T junction touching, not crossing', () => {
    const result = segmentIntersection(
      segment(vec2(0, 0), vec2(10, 0)),
      segment(vec2(5, 0), vec2(5, 8)),
    );
    expect(result.kind).toBe('touching');
  });

  it('reports parallel segments as not meeting', () => {
    expect(
      segmentIntersection(segment(vec2(0, 0), vec2(10, 0)), segment(vec2(0, 1), vec2(10, 1))).kind,
    ).toBe('none');
  });

  it('reports disjoint segments as not meeting', () => {
    expect(
      segmentIntersection(segment(vec2(0, 0), vec2(1, 0)), segment(vec2(5, 5), vec2(6, 6))).kind,
    ).toBe('none');
  });

  it('returns the overlapping piece of collinear segments', () => {
    const result = segmentIntersection(
      segment(vec2(0, 0), vec2(10, 0)),
      segment(vec2(4, 0), vec2(20, 0)),
    );
    expect(result.kind).toBe('collinear');
    const overlap = result.overlap;
    expect(overlap).toBeDefined();
    expect(segmentLength(overlap!)).toBeCloseTo(6, 9);
    expect(vecClose(overlap!.a, vec2(4, 0), 1e-9)).toBe(true);
    expect(vecClose(overlap!.b, vec2(10, 0), 1e-9)).toBe(true);
  });

  it('returns the overlap regardless of the order of the ends', () => {
    const result = segmentIntersection(
      segment(vec2(10, 0), vec2(0, 0)),
      segment(vec2(20, 0), vec2(4, 0)),
    );
    expect(result.kind).toBe('collinear');
    expect(segmentLength(result.overlap!)).toBeCloseTo(6, 9);
  });

  it('reports collinear segments meeting at one end as a point', () => {
    const result = segmentIntersection(
      segment(vec2(0, 0), vec2(10, 0)),
      segment(vec2(10, 0), vec2(30, 0)),
    );
    expect(result.kind).toBe('point');
    expect(vecClose(result.point as Vec2, vec2(10, 0), 1e-9)).toBe(true);
  });

  it('reports collinear but disjoint segments as not meeting', () => {
    expect(
      segmentIntersection(segment(vec2(0, 0), vec2(10, 0)), segment(vec2(11, 0), vec2(30, 0))).kind,
    ).toBe('none');
  });

  it('handles a degenerate segment lying on the other', () => {
    const result = segmentIntersection(
      segment(vec2(5, 0), vec2(5, 0)),
      segment(vec2(0, 0), vec2(10, 0)),
    );
    expect(result.kind).toBe('point');
  });

  it('is symmetric in its arguments', () => {
    const next = lcg(121);
    for (let i = 0; i < 400; i += 1) {
      const p = segment(randomVec(next, 30), randomVec(next, 30));
      const q = segment(randomVec(next, 30), randomVec(next, 30));
      expect(segmentsIntersect(p, q)).toBe(segmentsIntersect(q, p));
    }
  });

  it('places the reported point on both segments', () => {
    const next = lcg(122);
    let seen = 0;
    for (let i = 0; i < 600; i += 1) {
      const p = segment(randomVec(next, 20), randomVec(next, 20));
      const q = segment(randomVec(next, 20), randomVec(next, 20));
      const result = segmentIntersection(p, q);
      if (result.kind !== 'point' && result.kind !== 'touching') continue;
      seen += 1;
      expect(segmentContainsPoint(p, result.point as Vec2)).toBe(true);
      expect(segmentContainsPoint(q, result.point as Vec2)).toBe(true);
    }
    expect(seen).toBeGreaterThan(20);
  });
});

describe('segmentDistance', () => {
  it('is zero exactly when the segments meet', () => {
    const next = lcg(131);
    for (let i = 0; i < 400; i += 1) {
      const p = segment(randomVec(next, 30), randomVec(next, 30));
      const q = segment(randomVec(next, 30), randomVec(next, 30));
      expect(segmentDistance(p, q) === 0).toBe(segmentsIntersect(p, q));
    }
  });

  it('measures the gap between two parallel segments', () => {
    expect(
      segmentDistance(segment(vec2(0, 0), vec2(10, 0)), segment(vec2(2, 7), vec2(8, 7))),
    ).toBeCloseTo(7, 12);
  });

  it('is symmetric', () => {
    const next = lcg(132);
    for (let i = 0; i < 200; i += 1) {
      const p = segment(randomVec(next, 30), randomVec(next, 30));
      const q = segment(randomVec(next, 30), randomVec(next, 30));
      expect(segmentDistance(p, q)).toBeCloseTo(segmentDistance(q, p), 9);
    }
  });
});

describe('polylines', () => {
  const line = [vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10)];

  it('measures nothing across fewer than two points', () => {
    expect(polylineLength([])).toBe(0);
    expect(polylineLength([vec2(3, 3)])).toBe(0);
  });

  it('sums its segments', () => {
    expect(polylineLength(line)).toBeCloseTo(30, 12);
  });

  it('walks to a point a given distance along', () => {
    expect(vecClose(pointAlongPolyline(line, 0), vec2(0, 0), 1e-12)).toBe(true);
    expect(vecClose(pointAlongPolyline(line, 5), vec2(5, 0), 1e-9)).toBe(true);
    expect(vecClose(pointAlongPolyline(line, 15), vec2(10, 5), 1e-9)).toBe(true);
    expect(vecClose(pointAlongPolyline(line, 25), vec2(5, 10), 1e-9)).toBe(true);
  });

  it('clamps rather than refusing beyond either end', () => {
    expect(vecClose(pointAlongPolyline(line, -100), vec2(0, 0), 1e-12)).toBe(true);
    expect(vecClose(pointAlongPolyline(line, 1000), vec2(0, 10), 1e-12)).toBe(true);
  });

  it('makes the walked distance match the requested one', () => {
    const next = lcg(141);
    const total = polylineLength(line);
    for (let i = 0; i < 200; i += 1) {
      const along = next() * total;
      const point = pointAlongPolyline(line, along);
      expect(projectOntoPolyline(line, point).along).toBeCloseTo(along, 6);
    }
  });

  it('refuses an empty polyline', () => {
    try {
      pointAlongPolyline([], 3);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });

  it('projects a point onto the nearest segment', () => {
    const found = projectOntoPolyline(line, vec2(12, 4));
    expect(found.segmentIndex).toBe(1);
    expect(found.distance).toBeCloseTo(2, 9);
    expect(found.along).toBeCloseTo(14, 9);
  });

  it('never reports a projection further than the nearest vertex', () => {
    const next = lcg(142);
    for (let i = 0; i < 200; i += 1) {
      const query = randomVec(next, 40);
      const found = projectOntoPolyline(line, query);
      const nearestVertex = Math.min(...line.map((p) => distance(p, query)));
      expect(found.distance).toBeLessThanOrEqual(nearestVertex + 1e-9);
    }
  });
});

describe('splitPolylineAt', () => {
  const line = [vec2(0, 0), vec2(10, 0), vec2(10, 10)];

  it('conserves the total length across the split', () => {
    const next = lcg(151);
    const total = polylineLength(line);
    for (let i = 0; i < 100; i += 1) {
      const along = next() * total;
      const { head, tail } = splitPolylineAt(line, along);
      expect(polylineLength(head) + polylineLength(tail)).toBeCloseTo(total, 6);
      expect(polylineLength(head)).toBeCloseTo(along, 6);
    }
  });

  it('joins the halves at a shared point', () => {
    const { head, tail } = splitPolylineAt(line, 7);
    expect(vecClose(head[head.length - 1] as Vec2, tail[0] as Vec2, 1e-12)).toBe(true);
  });

  it('does not repeat a vertex when the cut lands on one', () => {
    const { head, tail } = splitPolylineAt(line, 10);
    expect(head).toHaveLength(2);
    expect(tail).toHaveLength(2);
    expect(vecClose(tail[0] as Vec2, vec2(10, 0), 1e-12)).toBe(true);
    expect(vecClose(tail[1] as Vec2, vec2(10, 10), 1e-12)).toBe(true);
  });

  it('gives the whole line to one side when the cut is past an end', () => {
    expect(splitPolylineAt(line, -5).head).toHaveLength(1);
    expect(splitPolylineAt(line, -5).tail).toHaveLength(3);
    expect(splitPolylineAt(line, 500).head).toHaveLength(3);
    expect(splitPolylineAt(line, 500).tail).toHaveLength(1);
  });
});

describe('offsetSegment', () => {
  it('shifts to the left of the direction of travel', () => {
    const shifted = offsetSegment(segment(vec2(0, 0), vec2(10, 0)), 3);
    expect(shifted.a.y).toBeCloseTo(3, 12);
    expect(shifted.b.y).toBeCloseTo(3, 12);
  });

  it('keeps the length and moves by the offset', () => {
    const next = lcg(161);
    for (let i = 0; i < 200; i += 1) {
      const s = segment(randomVec(next), randomVec(next));
      if (segmentLength(s) < 1e-6) continue;
      const offset = (next() - 0.5) * 50;
      const shifted = offsetSegment(s, offset);
      expect(segmentLength(shifted)).toBeCloseTo(segmentLength(s), 8);
      expect(distanceToLine(s, shifted.a)).toBeCloseTo(Math.abs(offset), 8);
    }
  });

  it('leaves a degenerate segment alone, having no direction to offset from', () => {
    const s = segment(vec2(2, 2), vec2(2, 2));
    expect(vecClose(offsetSegment(s, 9).a, vec2(2, 2))).toBe(true);
  });

  it('reverses the shift when the segment is reversed', () => {
    const forward = offsetSegment(segment(vec2(0, 0), vec2(10, 0)), 4);
    const backward = offsetSegment(segment(vec2(10, 0), vec2(0, 0)), 4);
    expect(forward.a.y).toBeCloseTo(-backward.a.y, 12);
  });

  it('agrees with a normalised perpendicular displacement', () => {
    const next = lcg(162);
    for (let i = 0; i < 100; i += 1) {
      const s = segment(randomVec(next), randomVec(next));
      const len = segmentLength(s);
      if (len < 1e-6) continue;
      const offset = next() * 20;
      const shifted = offsetSegment(s, offset);
      const moved = vec2(shifted.a.x - s.a.x, shifted.a.y - s.a.y);
      expect(length(moved)).toBeCloseTo(offset, 8);
    }
  });
});
