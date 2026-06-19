import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  boxArea,
  boxCentre,
  boxContainsBox,
  boxContainsPoint,
  boxCorners,
  boxHeight,
  boxOfPoints,
  boxOfPolygon,
  boxPad,
  boxUnion,
  boxWidth,
  boxesIntersect,
  closeRing,
  distanceToRing,
  ensureWinding,
  openRing,
  planeBox,
  pointInPolygon,
  pointInRing,
  pointOnRing,
  polygon,
  polygonArea,
  polygonCentroid,
  polygonPerimeter,
  ringArea,
  ringCentroid,
  ringEdges,
  ringIsClockwise,
  ringPerimeter,
  ringSelfIntersects,
  signedDistanceToPolygon,
  signedRingArea,
  type Ring,
} from './polygon.js';
import { distance, vec2, vecClose, type Vec2 } from './vector.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** A regular polygon, counter-clockwise, whose area and centroid are known in closed form. */
function regular(sides: number, radius: number, centre: Vec2 = vec2(0, 0)): Ring {
  const points: Vec2[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = (2 * Math.PI * i) / sides;
    points.push(vec2(centre.x + radius * Math.cos(angle), centre.y + radius * Math.sin(angle)));
  }
  return points;
}

const unitSquare: Ring = [vec2(0, 0), vec2(1, 0), vec2(1, 1), vec2(0, 1)];

/**
 * Point-in-ring decided by a Monte Carlo estimate of the ring's area. Not a
 * predicate — it is the area that is compared, so this checks the predicate
 * against the shoelace formula through a route sharing no code with either.
 */
function areaByRejection(ring: Ring, samples: number, next: () => number): number {
  const box = boxOfPoints(openRing(ring));
  let hits = 0;
  for (let i = 0; i < samples; i += 1) {
    const p = vec2(box.minX + next() * boxWidth(box), box.minY + next() * boxHeight(box));
    if (pointInRing(ring, p)) hits += 1;
  }
  return (hits / samples) * boxArea(box);
}

describe('ring normalisation', () => {
  it('drops a repeated closing point', () => {
    expect(openRing([...unitSquare, vec2(0, 0)])).toHaveLength(4);
  });

  it('leaves an already open ring alone', () => {
    expect(openRing(unitSquare)).toHaveLength(4);
  });

  it('closes and reopens to the same ring', () => {
    const closed = closeRing(unitSquare);
    expect(closed).toHaveLength(5);
    expect(openRing(closed)).toHaveLength(4);
  });

  it('leaves an empty ring empty in both directions', () => {
    expect(closeRing([])).toHaveLength(0);
    expect(openRing([])).toHaveLength(0);
  });

  it('emits one edge per vertex, including the closing one', () => {
    const edges = ringEdges(unitSquare);
    expect(edges).toHaveLength(4);
    expect(vecClose(edges[3]!.b, vec2(0, 0), 1e-12)).toBe(true);
  });

  it('emits no edges for fewer than two points', () => {
    expect(ringEdges([vec2(1, 1)])).toHaveLength(0);
    expect(ringEdges([])).toHaveLength(0);
  });
});

describe('area', () => {
  it('measures the unit square', () => {
    expect(signedRingArea(unitSquare)).toBeCloseTo(1, 12);
  });

  it('signs a counter-clockwise ring positive and its reverse negative', () => {
    expect(signedRingArea(unitSquare)).toBeGreaterThan(0);
    expect(signedRingArea([...unitSquare].reverse())).toBeLessThan(0);
    expect(ringArea([...unitSquare].reverse())).toBeCloseTo(1, 12);
  });

  it('agrees with the closed form for a regular polygon', () => {
    for (const sides of [3, 4, 5, 6, 8, 12, 40]) {
      const radius = 10;
      const expected = (sides / 2) * radius * radius * Math.sin((2 * Math.PI) / sides);
      expect(ringArea(regular(sides, radius))).toBeCloseTo(expected, 8);
    }
  });

  it('approaches the area of a circle as the sides multiply', () => {
    const radius = 7;
    const dense = ringArea(regular(20000, radius));
    expect(dense / (Math.PI * radius * radius)).toBeCloseTo(1, 7);
  });

  it('is unchanged by translation', () => {
    const next = lcg(201);
    for (let i = 0; i < 50; i += 1) {
      const dx = (next() - 0.5) * 1000;
      const dy = (next() - 0.5) * 1000;
      const moved = regular(7, 4).map((p) => vec2(p.x + dx, p.y + dy));
      expect(ringArea(moved)).toBeCloseTo(ringArea(regular(7, 4)), 6);
    }
  });

  it('is unchanged by rotation', () => {
    const next = lcg(202);
    const base = regular(9, 5);
    for (let i = 0; i < 50; i += 1) {
      const angle = next() * 2 * Math.PI;
      const turned = base.map((p) =>
        vec2(
          p.x * Math.cos(angle) - p.y * Math.sin(angle),
          p.x * Math.sin(angle) + p.y * Math.cos(angle),
        ),
      );
      expect(ringArea(turned)).toBeCloseTo(ringArea(base), 8);
    }
  });

  it('scales with the square of a scaling', () => {
    const base = regular(6, 3);
    for (const factor of [0.5, 2, 7.5]) {
      const scaled = base.map((p) => vec2(p.x * factor, p.y * factor));
      expect(ringArea(scaled)).toBeCloseTo(ringArea(base) * factor * factor, 8);
    }
  });

  it('measures a degenerate ring as zero', () => {
    expect(ringArea([vec2(0, 0), vec2(1, 1), vec2(2, 2)])).toBeCloseTo(0, 12);
    expect(ringArea([vec2(0, 0), vec2(1, 1)])).toBe(0);
    expect(ringArea([])).toBe(0);
  });

  it('agrees with a Monte Carlo estimate', () => {
    const next = lcg(203);
    const ring = regular(7, 12);
    expect(areaByRejection(ring, 200000, next) / ringArea(ring)).toBeCloseTo(1, 1);
  });
});

describe('winding', () => {
  it('reads the sign of the area', () => {
    expect(ringIsClockwise(unitSquare)).toBe(false);
    expect(ringIsClockwise([...unitSquare].reverse())).toBe(true);
  });

  it('leaves a ring alone when it already winds the requested way', () => {
    const same = ensureWinding(unitSquare, false);
    expect(same[0]).toBe(unitSquare[0]);
    expect(same[1]).toBe(unitSquare[1]);
  });

  it('reverses a ring that does not', () => {
    const flipped = ensureWinding(unitSquare, true);
    expect(ringIsClockwise(flipped)).toBe(true);
    expect(ringArea(flipped)).toBeCloseTo(1, 12);
  });

  it('is idempotent', () => {
    const next = lcg(211);
    for (let i = 0; i < 50; i += 1) {
      const wanted = next() < 0.5;
      const once = ensureWinding(regular(5, 3), wanted);
      const twice = ensureWinding(once, wanted);
      expect(twice.map((p) => `${p.x},${p.y}`)).toEqual(once.map((p) => `${p.x},${p.y}`));
    }
  });
});

describe('perimeter', () => {
  it('measures the unit square as four', () => {
    expect(ringPerimeter(unitSquare)).toBeCloseTo(4, 12);
  });

  it('agrees with the closed form for a regular polygon', () => {
    for (const sides of [3, 5, 9, 17]) {
      const radius = 6;
      const expected = 2 * sides * radius * Math.sin(Math.PI / sides);
      expect(ringPerimeter(regular(sides, radius))).toBeCloseTo(expected, 9);
    }
  });

  it('approaches the circumference of a circle', () => {
    expect(ringPerimeter(regular(20000, 7)) / (2 * Math.PI * 7)).toBeCloseTo(1, 8);
  });
});

describe('centroid', () => {
  it('finds the centre of the unit square', () => {
    expect(vecClose(ringCentroid(unitSquare), vec2(0.5, 0.5), 1e-12)).toBe(true);
  });

  it('finds the centre of a regular polygon wherever it sits', () => {
    const next = lcg(221);
    for (let i = 0; i < 40; i += 1) {
      const centre = vec2((next() - 0.5) * 500, (next() - 0.5) * 500);
      expect(vecClose(ringCentroid(regular(11, 8, centre)), centre, 1e-8)).toBe(true);
    }
  });

  it('does not depend on the winding', () => {
    const ring = regular(6, 4, vec2(3, -2));
    expect(vecClose(ringCentroid([...ring].reverse()), ringCentroid(ring), 1e-9)).toBe(true);
  });

  it('falls back to the mean of the vertices for a ring with no area', () => {
    const line = [vec2(0, 0), vec2(2, 0), vec2(4, 0)];
    const centroid = ringCentroid(line);
    expect(Number.isFinite(centroid.x)).toBe(true);
    expect(vecClose(centroid, vec2(2, 0), 1e-9)).toBe(true);
  });

  it('refuses a ring with no points at all', () => {
    try {
      ringCentroid([]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });

  it('splits a rectangle at its own centroid into equal halves', () => {
    const rect: Ring = [vec2(0, 0), vec2(10, 0), vec2(10, 4), vec2(0, 4)];
    const centroid = ringCentroid(rect);
    const left: Ring = [vec2(0, 0), vec2(centroid.x, 0), vec2(centroid.x, 4), vec2(0, 4)];
    expect(ringArea(left)).toBeCloseTo(ringArea(rect) / 2, 9);
  });
});

describe('pointInRing', () => {
  it('accepts a point inside and rejects one outside', () => {
    expect(pointInRing(unitSquare, vec2(0.5, 0.5))).toBe(true);
    expect(pointInRing(unitSquare, vec2(1.5, 0.5))).toBe(false);
  });

  it('counts a point on an edge as inside', () => {
    expect(pointInRing(unitSquare, vec2(0.5, 0))).toBe(true);
    expect(pointInRing(unitSquare, vec2(0, 0))).toBe(true);
    expect(pointOnRing(unitSquare, vec2(1, 0.25))).toBe(true);
  });

  it('is not fooled by a ray passing exactly through a vertex', () => {
    // The ray from (-5, 1) in +x meets the square's top-left corner head on.
    const diamond: Ring = [vec2(0, 0), vec2(1, 1), vec2(2, 0), vec2(1, -1)];
    expect(pointInRing(diamond, vec2(-5, 1))).toBe(false);
    expect(pointInRing(diamond, vec2(-5, 0))).toBe(false);
    expect(pointInRing(diamond, vec2(1, 0))).toBe(true);
  });

  it('does not depend on the winding', () => {
    const next = lcg(231);
    const ring = regular(9, 10);
    const reversed = [...ring].reverse();
    for (let i = 0; i < 400; i += 1) {
      const p = vec2((next() - 0.5) * 30, (next() - 0.5) * 30);
      expect(pointInRing(reversed, p)).toBe(pointInRing(ring, p));
    }
  });

  it('agrees with the distance to the centre for a circle', () => {
    const next = lcg(232);
    const radius = 10;
    const ring = regular(4000, radius);
    for (let i = 0; i < 500; i += 1) {
      const p = vec2((next() - 0.5) * 30, (next() - 0.5) * 30);
      const r = distance(p, vec2(0, 0));
      if (Math.abs(r - radius) < 0.05) continue;
      expect(pointInRing(ring, p)).toBe(r < radius);
    }
  });

  it('handles a concave ring where a convex test would fail', () => {
    // A C shape opening to the right. The centre of its bounding box is outside.
    const cShape: Ring = [
      vec2(0, 0),
      vec2(10, 0),
      vec2(10, 3),
      vec2(3, 3),
      vec2(3, 7),
      vec2(10, 7),
      vec2(10, 10),
      vec2(0, 10),
    ];
    expect(pointInRing(cShape, vec2(1, 5))).toBe(true);
    expect(pointInRing(cShape, vec2(7, 5))).toBe(false);
    expect(pointInRing(cShape, vec2(5, 1))).toBe(true);
  });

  it('rejects everything for a ring of fewer than three points', () => {
    expect(pointInRing([vec2(0, 0), vec2(1, 1)], vec2(0.5, 0.5))).toBe(false);
    expect(pointInRing([], vec2(0, 0))).toBe(false);
  });
});

describe('polygons with holes', () => {
  const outer: Ring = [vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10)];
  const hole: Ring = [vec2(3, 3), vec2(3, 7), vec2(7, 7), vec2(7, 3)];
  const shape = polygon(outer, [hole]);

  it('subtracts the hole from the area', () => {
    expect(polygonArea(shape)).toBeCloseTo(100 - 16, 9);
  });

  it('adds the hole to the perimeter', () => {
    expect(polygonPerimeter(shape)).toBeCloseTo(40 + 16, 9);
  });

  it('never reports a negative area when the holes exceed the outer ring', () => {
    const swallowed = polygon(hole, [outer]);
    expect(polygonArea(swallowed)).toBe(0);
  });

  it('excludes a point inside a hole', () => {
    expect(pointInPolygon(shape, vec2(5, 5))).toBe(false);
    expect(pointInPolygon(shape, vec2(1, 1))).toBe(true);
    expect(pointInPolygon(shape, vec2(11, 1))).toBe(false);
  });

  it('keeps a point on a hole edge, which is on the boundary', () => {
    expect(pointInPolygon(shape, vec2(3, 5))).toBe(true);
  });

  it('places the centroid away from the hole when the hole is off centre', () => {
    const offset = polygon(outer, [[vec2(1, 1), vec2(1, 4), vec2(4, 4), vec2(4, 1)]]);
    const centroid = polygonCentroid(offset);
    expect(centroid.x).toBeGreaterThan(5);
    expect(centroid.y).toBeGreaterThan(5);
  });

  it('keeps the centroid at the centre for a symmetric hole', () => {
    expect(vecClose(polygonCentroid(shape), vec2(5, 5), 1e-8)).toBe(true);
  });

  it('agrees with the outer centroid when there are no holes', () => {
    const plain = polygon(outer);
    expect(vecClose(polygonCentroid(plain), ringCentroid(outer), 1e-12)).toBe(true);
  });

  it('measures the boundary distance from either side', () => {
    expect(distanceToRing(outer, vec2(5, 12))).toBeCloseTo(2, 9);
    expect(distanceToRing(outer, vec2(5, 8))).toBeCloseTo(2, 9);
  });

  it('signs the distance by which side of the polygon a point is on', () => {
    expect(signedDistanceToPolygon(shape, vec2(1, 5))).toBeCloseTo(-1, 9);
    expect(signedDistanceToPolygon(shape, vec2(-2, 5))).toBeCloseTo(2, 9);
    expect(signedDistanceToPolygon(shape, vec2(5, 5))).toBeCloseTo(2, 9);
  });
});

describe('boxes', () => {
  it('refuses inverted bounds', () => {
    try {
      planeBox(5, 0, 1, 10);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_BOUNDS')).toBe(true);
    }
  });

  it('refuses bounds that are not finite', () => {
    try {
      planeBox(0, 0, Number.NaN, 1);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('accepts a box of zero extent', () => {
    const point = planeBox(3, 3, 3, 3);
    expect(boxArea(point)).toBe(0);
    expect(boxContainsPoint(point, vec2(3, 3))).toBe(true);
  });

  it('bounds a set of points tightly', () => {
    const box = boxOfPoints([vec2(1, 5), vec2(-2, 0), vec2(4, 3)]);
    expect(box.minX).toBe(-2);
    expect(box.maxX).toBe(4);
    expect(box.minY).toBe(0);
    expect(box.maxY).toBe(5);
  });

  it('contains every point it was built from', () => {
    const next = lcg(241);
    const points = Array.from({ length: 200 }, () =>
      vec2((next() - 0.5) * 900, (next() - 0.5) * 900),
    );
    const box = boxOfPoints(points);
    for (const point of points) expect(boxContainsPoint(box, point)).toBe(true);
  });

  it('refuses to bound nothing', () => {
    try {
      boxOfPoints([]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });

  it('bounds a polygon by its outer ring', () => {
    const box = boxOfPolygon(
      polygon(unitSquare, [[vec2(0.2, 0.2), vec2(0.8, 0.2), vec2(0.5, 0.8)]]),
    );
    expect(boxArea(box)).toBeCloseTo(1, 12);
  });

  it('measures width, height, area and centre', () => {
    const box = planeBox(2, 4, 12, 9);
    expect(boxWidth(box)).toBe(10);
    expect(boxHeight(box)).toBe(5);
    expect(boxArea(box)).toBe(50);
    expect(vecClose(boxCentre(box), vec2(7, 6.5), 1e-12)).toBe(true);
  });

  it('lists its corners counter-clockwise', () => {
    expect(signedRingArea(boxCorners(planeBox(0, 0, 3, 2)))).toBeCloseTo(6, 12);
  });

  it('detects touching boxes as intersecting', () => {
    expect(boxesIntersect(planeBox(0, 0, 1, 1), planeBox(1, 0, 2, 1))).toBe(true);
    expect(boxesIntersect(planeBox(0, 0, 1, 1), planeBox(1.001, 0, 2, 1))).toBe(false);
  });

  it('is symmetric about intersection', () => {
    const next = lcg(242);
    for (let i = 0; i < 200; i += 1) {
      const a = boxOfPoints([vec2(next() * 10, next() * 10), vec2(next() * 10, next() * 10)]);
      const b = boxOfPoints([vec2(next() * 10, next() * 10), vec2(next() * 10, next() * 10)]);
      expect(boxesIntersect(a, b)).toBe(boxesIntersect(b, a));
    }
  });

  it('contains a box it was unioned with', () => {
    const next = lcg(243);
    for (let i = 0; i < 200; i += 1) {
      const a = boxOfPoints([vec2(next() * 10, next() * 10), vec2(next() * 10, next() * 10)]);
      const b = boxOfPoints([vec2(next() * 10, next() * 10), vec2(next() * 10, next() * 10)]);
      const union = boxUnion(a, b);
      expect(boxContainsBox(union, a)).toBe(true);
      expect(boxContainsBox(union, b)).toBe(true);
      expect(boxArea(union)).toBeGreaterThanOrEqual(Math.max(boxArea(a), boxArea(b)) - 1e-9);
    }
  });

  it('grows by the padding on every side', () => {
    const padded = boxPad(planeBox(0, 0, 10, 10), 2);
    expect(padded.minX).toBe(-2);
    expect(padded.maxY).toBe(12);
  });

  it('refuses to shrink a box past itself', () => {
    try {
      boxPad(planeBox(0, 0, 2, 2), -3);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_BOUNDS')).toBe(true);
    }
  });
});

describe('ringSelfIntersects', () => {
  it('accepts a simple ring', () => {
    expect(ringSelfIntersects(unitSquare)).toBe(false);
    expect(ringSelfIntersects(regular(9, 5))).toBe(false);
  });

  it('finds the crossing in a bow tie', () => {
    expect(ringSelfIntersects([vec2(0, 0), vec2(2, 2), vec2(2, 0), vec2(0, 2)])).toBe(true);
  });

  it('accepts a concave but simple ring', () => {
    expect(ringSelfIntersects([vec2(0, 0), vec2(4, 0), vec2(4, 4), vec2(2, 1), vec2(0, 4)])).toBe(
      false,
    );
  });

  it('says nothing crosses in a ring too small to have two edges', () => {
    expect(ringSelfIntersects([vec2(0, 0), vec2(1, 1)])).toBe(false);
    expect(ringSelfIntersects([])).toBe(false);
  });
});
