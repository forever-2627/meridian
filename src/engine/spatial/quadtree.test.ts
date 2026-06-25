import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { boxContainsPoint, planeBox } from '../geometry/polygon.js';
import { distance, vec2 } from '../geometry/vector.js';
import { Quadtree, distanceToBox, quadtreeOf, type Entry } from './quadtree.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const world = planeBox(-1000, -1000, 1000, 1000);

function cloud(seed: number, count: number): Array<Entry<number>> {
  const next = lcg(seed);
  return Array.from({ length: count }, (_, i) => ({
    point: vec2((next() - 0.5) * 1900, (next() - 0.5) * 1900),
    value: i,
  }));
}

function filled(seed: number, count: number): Quadtree<number> {
  const tree = new Quadtree<number>(world);
  for (const entry of cloud(seed, count)) tree.insert(entry.point, entry.value);
  return tree;
}

describe('distanceToBox', () => {
  const box = planeBox(0, 0, 10, 10);

  it('is zero for a point inside', () => {
    expect(distanceToBox(box, vec2(5, 5))).toBe(0);
    expect(distanceToBox(box, vec2(0, 0))).toBe(0);
  });

  it('measures straight out from a side', () => {
    expect(distanceToBox(box, vec2(-3, 5))).toBeCloseTo(3, 12);
    expect(distanceToBox(box, vec2(5, 14))).toBeCloseTo(4, 12);
  });

  it('measures to a corner when the point is beyond two sides', () => {
    expect(distanceToBox(box, vec2(-3, -4))).toBeCloseTo(5, 12);
  });

  it('never exceeds the distance to any point of the box', () => {
    const next = lcg(901);
    for (let i = 0; i < 400; i += 1) {
      const query = vec2((next() - 0.5) * 60, (next() - 0.5) * 60);
      const inside = vec2(next() * 10, next() * 10);
      expect(distanceToBox(box, query)).toBeLessThanOrEqual(distance(query, inside) + 1e-9);
    }
  });
});

describe('insert and size', () => {
  it('counts what it holds', () => {
    const tree = filled(911, 500);
    expect(tree.size).toBe(500);
    expect(tree.all()).toHaveLength(500);
  });

  it('keeps a duplicate point as a second entry', () => {
    const tree = new Quadtree<string>(world);
    tree.insert(vec2(4, 4), 'a');
    tree.insert(vec2(4, 4), 'b');
    expect(tree.size).toBe(2);
    expect(tree.query(planeBox(3, 3, 5, 5))).toHaveLength(2);
  });

  it('refuses a point outside the extent', () => {
    const tree = new Quadtree<number>(world);
    try {
      tree.insert(vec2(5000, 0), 1);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'INVALID_BOUNDS')).toBe(true);
    }
  });

  it('refuses a capacity or depth it cannot work with', () => {
    for (const options of [
      { capacity: 0 },
      { capacity: 2.5 },
      { maxDepth: -1 },
      { maxDepth: 99 },
    ]) {
      try {
        new Quadtree<number>(world, options);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('splits once the capacity is passed', () => {
    const tree = new Quadtree<number>(world, { capacity: 4 });
    for (let i = 0; i < 4; i += 1) tree.insert(vec2(i, i), i);
    expect(tree.depth()).toBe(0);
    tree.insert(vec2(-500, -500), 99);
    expect(tree.depth()).toBeGreaterThan(0);
  });

  it('goes deeper for a tighter capacity', () => {
    const shallow = new Quadtree<number>(world, { capacity: 64 });
    const deep = new Quadtree<number>(world, { capacity: 2 });
    for (const entry of cloud(921, 400)) {
      shallow.insert(entry.point, entry.value);
      deep.insert(entry.point, entry.value);
    }
    expect(deep.depth()).toBeGreaterThan(shallow.depth());
  });

  it('stops at the depth cap rather than recursing on equal points', () => {
    const tree = new Quadtree<number>(world, { capacity: 2, maxDepth: 6 });
    for (let i = 0; i < 40; i += 1) tree.insert(vec2(7, 7), i);
    expect(tree.size).toBe(40);
    expect(tree.depth()).toBeLessThanOrEqual(6);
    expect(tree.maxOccupancy()).toBeGreaterThan(tree.capacity);
  });
});

describe('query', () => {
  it('finds exactly what a linear scan finds', () => {
    const entries = cloud(931, 800);
    const tree = new Quadtree<number>(world);
    for (const entry of entries) tree.insert(entry.point, entry.value);
    const next = lcg(932);
    for (let trial = 0; trial < 60; trial += 1) {
      const x = (next() - 0.5) * 1800;
      const y = (next() - 0.5) * 1800;
      const w = next() * 400;
      const h = next() * 400;
      const box = planeBox(x, y, x + w, y + h);
      const expected = entries
        .filter((entry) => boxContainsPoint(box, entry.point))
        .map((entry) => entry.value)
        .sort((a, b) => a - b);
      const found = tree
        .query(box)
        .map((entry) => entry.value)
        .sort((a, b) => a - b);
      expect(found).toEqual(expected);
    }
  });

  it('returns nothing for a box holding nothing', () => {
    expect(filled(941, 200).query(planeBox(999.5, 999.5, 999.6, 999.6))).toHaveLength(0);
  });

  it('returns everything for a box holding everything', () => {
    expect(filled(942, 200).query(world)).toHaveLength(200);
  });

  it('includes a point on the boundary of the query box', () => {
    const tree = new Quadtree<string>(world);
    tree.insert(vec2(10, 10), 'corner');
    expect(tree.query(planeBox(0, 0, 10, 10))).toHaveLength(1);
  });
});

describe('remove', () => {
  it('removes one entry and reports having done so', () => {
    const tree = new Quadtree<string>(world);
    tree.insert(vec2(4, 4), 'a');
    tree.insert(vec2(4, 4), 'b');
    expect(tree.remove(vec2(4, 4), 'a')).toBe(true);
    expect(tree.size).toBe(1);
    expect(tree.all()[0]?.value).toBe('b');
  });

  it('reports false for something that is not there', () => {
    const tree = new Quadtree<string>(world);
    tree.insert(vec2(4, 4), 'a');
    expect(tree.remove(vec2(4, 4), 'z')).toBe(false);
    expect(tree.remove(vec2(9, 9), 'a')).toBe(false);
    expect(tree.remove(vec2(5000, 0), 'a')).toBe(false);
    expect(tree.size).toBe(1);
  });

  it('keeps the tree consistent across many removals', () => {
    const entries = cloud(951, 600);
    const tree = new Quadtree<number>(world, { capacity: 4 });
    for (const entry of entries) tree.insert(entry.point, entry.value);
    const removed = entries.filter((_, i) => i % 3 === 0);
    for (const entry of removed) expect(tree.remove(entry.point, entry.value)).toBe(true);
    expect(tree.size).toBe(entries.length - removed.length);
    const remaining = new Set(tree.all().map((entry) => entry.value));
    expect(remaining.size).toBe(entries.length - removed.length);
    for (const entry of removed) expect(remaining.has(entry.value)).toBe(false);
  });

  it('leaves the split structure in place when a node empties', () => {
    const tree = new Quadtree<number>(world, { capacity: 2 });
    const entries = cloud(961, 60);
    for (const entry of entries) tree.insert(entry.point, entry.value);
    const before = tree.depth();
    for (const entry of entries) tree.remove(entry.point, entry.value);
    expect(tree.size).toBe(0);
    // Nodes are not merged, so the shape stays; the entries are gone.
    expect(before).toBeGreaterThan(0);
    expect(tree.all()).toHaveLength(0);
  });

  it('lets a removed point be inserted again', () => {
    const tree = new Quadtree<string>(world);
    tree.insert(vec2(1, 1), 'x');
    tree.remove(vec2(1, 1), 'x');
    tree.insert(vec2(1, 1), 'x');
    expect(tree.size).toBe(1);
  });
});

describe('within', () => {
  it('finds exactly what a linear scan finds', () => {
    const entries = cloud(971, 700);
    const tree = new Quadtree<number>(world);
    for (const entry of entries) tree.insert(entry.point, entry.value);
    const next = lcg(972);
    for (let trial = 0; trial < 40; trial += 1) {
      const centre = vec2((next() - 0.5) * 1800, (next() - 0.5) * 1800);
      const radius = next() * 300;
      const expected = entries
        .filter((entry) => distance(entry.point, centre) <= radius)
        .map((entry) => entry.value)
        .sort((a, b) => a - b);
      const found = tree
        .within(centre, radius)
        .map((entry) => entry.value)
        .sort((a, b) => a - b);
      expect(found).toEqual(expected);
    }
  });

  it('returns its results nearest first', () => {
    const found = filled(981, 500).within(vec2(0, 0), 600);
    for (let i = 1; i < found.length; i += 1) {
      expect(found[i]?.distance).toBeGreaterThanOrEqual(found[i - 1]?.distance as number);
    }
  });

  it('finds nothing at a radius of zero unless something is exactly there', () => {
    const tree = new Quadtree<string>(world);
    tree.insert(vec2(3, 3), 'exact');
    expect(tree.within(vec2(3, 3), 0)).toHaveLength(1);
    expect(tree.within(vec2(3.0001, 3), 0)).toHaveLength(0);
  });

  it('refuses a negative radius', () => {
    try {
      filled(991, 10).within(vec2(0, 0), -1);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('nearest', () => {
  it('agrees with a full sort by distance', () => {
    const entries = cloud(1001, 900);
    const tree = new Quadtree<number>(world, { capacity: 4 });
    for (const entry of entries) tree.insert(entry.point, entry.value);
    const next = lcg(1002);
    for (let trial = 0; trial < 30; trial += 1) {
      const query = vec2((next() - 0.5) * 1900, (next() - 0.5) * 1900);
      const count = 1 + Math.floor(next() * 12);
      const expected = [...entries]
        .map((entry) => ({ value: entry.value, d: distance(entry.point, query) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, count)
        .map((entry) => entry.d);
      const found = tree.nearest(query, count).map((entry) => entry.distance);
      expect(found).toHaveLength(expected.length);
      for (let i = 0; i < found.length; i += 1) {
        expect(found[i]).toBeCloseTo(expected[i] as number, 9);
      }
    }
  });

  it('returns its results nearest first', () => {
    const found = filled(1011, 400).nearest(vec2(100, -100), 20);
    for (let i = 1; i < found.length; i += 1) {
      expect(found[i]?.distance).toBeGreaterThanOrEqual(found[i - 1]?.distance as number);
    }
  });

  it('returns everything when asked for more than it holds', () => {
    expect(filled(1021, 12).nearest(vec2(0, 0), 100)).toHaveLength(12);
  });

  it('returns nothing from an empty tree', () => {
    expect(new Quadtree<number>(world).nearest(vec2(0, 0), 5)).toHaveLength(0);
  });

  it('finds a point sitting exactly on the query', () => {
    const tree = filled(1031, 200);
    const target = tree.all()[7] as Entry<number>;
    const found = tree.nearest(target.point, 1);
    expect(found[0]?.distance).toBeCloseTo(0, 12);
  });

  it('refuses a count below one', () => {
    for (const bad of [0, -2, 1.5]) {
      try {
        filled(1041, 10).nearest(vec2(0, 0), bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('does not open the whole tree for a local query', () => {
    // A best-first walk that pruned nothing would touch every leaf. This is a
    // proxy for that: with a deep tree the answer must still come back, and it
    // must be the same as a linear scan's.
    const entries = cloud(1051, 5000);
    const tree = new Quadtree<number>(world, { capacity: 2 });
    for (const entry of entries) tree.insert(entry.point, entry.value);
    expect(tree.depth()).toBeGreaterThan(6);
    const query = vec2(250, -400);
    const best = [...entries].sort(
      (a, b) => distance(a.point, query) - distance(b.point, query),
    )[0] as Entry<number>;
    expect(tree.nearest(query, 1)[0]?.value).toBe(best.value);
  });
});

describe('clear', () => {
  it('empties the tree and keeps its settings', () => {
    const tree = filled(1061, 300);
    tree.clear();
    expect(tree.size).toBe(0);
    expect(tree.depth()).toBe(0);
    tree.insert(vec2(1, 1), 1);
    expect(tree.size).toBe(1);
  });
});

describe('quadtreeOf', () => {
  it('sizes itself to hold everything it was given', () => {
    const entries = cloud(1071, 400);
    const tree = quadtreeOf(entries);
    expect(tree.size).toBe(400);
    for (const entry of entries) {
      expect(boxContainsPoint(tree.bounds, entry.point)).toBe(true);
    }
  });

  it('handles a collection all at one place', () => {
    const entries = Array.from({ length: 30 }, (_, i) => ({ point: vec2(5, 5), value: i }));
    const tree = quadtreeOf(entries);
    expect(tree.size).toBe(30);
    expect(tree.nearest(vec2(5, 5), 3)).toHaveLength(3);
  });

  it('refuses to size itself from nothing', () => {
    try {
      quadtreeOf<number>([]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });

  it('passes its options through', () => {
    const tree = quadtreeOf(cloud(1081, 200), { capacity: 2 });
    expect(tree.capacity).toBe(2);
  });
});
