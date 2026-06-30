import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { boxContainsBox, boxesIntersect, planeBox, type PlaneBox } from '../geometry/polygon.js';
import { vec2 } from '../geometry/vector.js';
import { DEFAULT_NODE_SIZE, PackedRTree, packBoxes } from './rtree.js';
import { distanceToBox } from './quadtree.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** Boxes scattered over a square, with widths spanning three orders of magnitude. */
function scatter(seed: number, count: number): PlaneBox[] {
  const next = lcg(seed);
  return Array.from({ length: count }, () => {
    const x = (next() - 0.5) * 2000;
    const y = (next() - 0.5) * 2000;
    const w = 0.1 + next() * 60;
    const h = 0.1 + next() * 60;
    return planeBox(x, y, x + w, y + h);
  });
}

describe('construction', () => {
  it('holds nothing when built from nothing', () => {
    const tree = new PackedRTree([]);
    expect(tree.size).toBe(0);
    expect(tree.bounds).toBeNull();
    expect(tree.height()).toBe(0);
    expect(tree.leafCount()).toBe(0);
    expect(tree.search(planeBox(-1, -1, 1, 1))).toHaveLength(0);
    expect(tree.nearest(vec2(0, 0), 3)).toHaveLength(0);
  });

  it('is a single leaf when it holds no more than a node', () => {
    const tree = new PackedRTree(scatter(1101, DEFAULT_NODE_SIZE));
    expect(tree.height()).toBe(1);
    expect(tree.leafCount()).toBe(1);
  });

  it('bounds everything it holds', () => {
    const boxes = scatter(1111, 500);
    const bounds = packBoxes(boxes).bounds as PlaneBox;
    for (const box of boxes) expect(boxContainsBox(bounds, box)).toBe(true);
  });

  it('makes about as many leaves as the node size implies', () => {
    for (const count of [50, 500, 5000]) {
      const tree = new PackedRTree(scatter(1121, count), 9);
      expect(tree.leafCount()).toBeGreaterThanOrEqual(Math.ceil(count / 9));
      expect(tree.leafCount()).toBeLessThan(count);
    }
  });

  it('grows its height logarithmically', () => {
    const small = new PackedRTree(scatter(1131, 100), 4).height();
    const large = new PackedRTree(scatter(1132, 100000), 4).height();
    expect(large).toBeGreaterThan(small);
    expect(large).toBeLessThan(20);
  });

  it('refuses a node size below two', () => {
    for (const bad of [1, 0, -3, 2.5]) {
      try {
        new PackedRTree(scatter(1141, 10), bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('packs leaves that are not the full height of the data', () => {
    // The point of the second sort. Packed on x alone, every leaf would span
    // the whole y extent; packed on both, a leaf covers a patch.
    const boxes = scatter(1151, 2000);
    const tree = new PackedRTree(boxes, 9);
    const bounds = tree.bounds as PlaneBox;
    const wholeHeight = bounds.maxY - bounds.minY;
    // A query one hundredth as tall as the data, spanning its full width.
    const strip = planeBox(
      bounds.minX,
      bounds.minY + wholeHeight / 2,
      bounds.maxX,
      bounds.minY + wholeHeight / 2 + wholeHeight / 100,
    );
    expect(tree.search(strip).length).toBeLessThan(boxes.length / 10);
  });
});

describe('search', () => {
  it('finds exactly what a linear scan finds', () => {
    const boxes = scatter(1201, 1500);
    const tree = new PackedRTree(boxes);
    const next = lcg(1202);
    for (let trial = 0; trial < 60; trial += 1) {
      const x = (next() - 0.5) * 2000;
      const y = (next() - 0.5) * 2000;
      const query = planeBox(x, y, x + next() * 400, y + next() * 400);
      const expected = boxes
        .map((box, index) => ({ box, index }))
        .filter((entry) => boxesIntersect(entry.box, query))
        .map((entry) => entry.index)
        .sort((a, b) => a - b);
      expect(tree.search(query).sort((a, b) => a - b)).toEqual(expected);
    }
  });

  it('finds everything for a query covering the extent', () => {
    const boxes = scatter(1211, 400);
    const tree = new PackedRTree(boxes);
    expect(tree.search(tree.bounds as PlaneBox)).toHaveLength(400);
  });

  it('finds nothing beyond the extent', () => {
    const tree = new PackedRTree(scatter(1221, 400));
    expect(tree.search(planeBox(100000, 100000, 100001, 100001))).toHaveLength(0);
  });

  it('counts a box merely touching the query', () => {
    const tree = new PackedRTree([planeBox(0, 0, 10, 10)]);
    expect(tree.search(planeBox(10, 5, 20, 6))).toHaveLength(1);
    expect(tree.search(planeBox(10.001, 5, 20, 6))).toHaveLength(0);
  });

  it('gives the same answers whatever the node size', () => {
    const boxes = scatter(1231, 900);
    const query = planeBox(-300, -200, 200, 350);
    const answers = [2, 4, 9, 32, 200].map((nodeSize) =>
      new PackedRTree(boxes, nodeSize).search(query).sort((a, b) => a - b),
    );
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  });

  it('handles many identical boxes', () => {
    const boxes = Array.from({ length: 200 }, () => planeBox(5, 5, 6, 6));
    const tree = new PackedRTree(boxes, 4);
    expect(tree.search(planeBox(0, 0, 10, 10))).toHaveLength(200);
    expect(tree.search(planeBox(20, 20, 30, 30))).toHaveLength(0);
  });
});

describe('searchContained', () => {
  it('finds exactly what a linear scan finds', () => {
    const boxes = scatter(1301, 1200);
    const tree = new PackedRTree(boxes);
    const next = lcg(1302);
    for (let trial = 0; trial < 50; trial += 1) {
      const x = (next() - 0.5) * 2000;
      const y = (next() - 0.5) * 2000;
      const query = planeBox(x, y, x + next() * 500, y + next() * 500);
      const expected = boxes
        .map((box, index) => ({ box, index }))
        .filter((entry) => boxContainsBox(query, entry.box))
        .map((entry) => entry.index)
        .sort((a, b) => a - b);
      expect(tree.searchContained(query).sort((a, b) => a - b)).toEqual(expected);
    }
  });

  it('never returns more than the overlap search does', () => {
    const boxes = scatter(1311, 800);
    const tree = new PackedRTree(boxes);
    const query = planeBox(-100, -100, 400, 400);
    const contained = new Set(tree.searchContained(query));
    for (const index of contained) expect(tree.search(query)).toContain(index);
    expect(contained.size).toBeLessThanOrEqual(tree.search(query).length);
  });

  it('takes a whole subtree without testing it when the query swallows the tree', () => {
    const boxes = scatter(1321, 600);
    const tree = new PackedRTree(boxes);
    const everything = tree.bounds as PlaneBox;
    expect(tree.searchContained(everything)).toHaveLength(600);
  });

  it('finds nothing for a query smaller than everything in it', () => {
    const tree = new PackedRTree([planeBox(0, 0, 100, 100)]);
    expect(tree.searchContained(planeBox(10, 10, 20, 20))).toHaveLength(0);
  });
});

describe('nearest', () => {
  it('agrees with a full sort by box distance', () => {
    const boxes = scatter(1401, 1000);
    const tree = new PackedRTree(boxes, 4);
    const next = lcg(1402);
    for (let trial = 0; trial < 30; trial += 1) {
      const query = vec2((next() - 0.5) * 2400, (next() - 0.5) * 2400);
      const count = 1 + Math.floor(next() * 10);
      const expected = boxes
        .map((box) => distanceToBox(box, query))
        .sort((a, b) => a - b)
        .slice(0, count);
      const found = tree.nearest(query, count).map((entry) => entry.distance);
      expect(found).toHaveLength(expected.length);
      for (let i = 0; i < found.length; i += 1) {
        expect(found[i]).toBeCloseTo(expected[i] as number, 9);
      }
    }
  });

  it('returns its results nearest first', () => {
    const found = new PackedRTree(scatter(1411, 500)).nearest(vec2(0, 0), 25);
    for (let i = 1; i < found.length; i += 1) {
      expect(found[i]?.distance).toBeGreaterThanOrEqual(found[i - 1]?.distance as number);
    }
  });

  it('reports zero for a query inside a box', () => {
    const tree = new PackedRTree([planeBox(0, 0, 10, 10), planeBox(50, 50, 60, 60)]);
    const found = tree.nearest(vec2(5, 5), 1);
    expect(found[0]?.distance).toBe(0);
    expect(found[0]?.index).toBe(0);
  });

  it('returns everything when asked for more than it holds', () => {
    expect(new PackedRTree(scatter(1421, 7)).nearest(vec2(0, 0), 50)).toHaveLength(7);
  });

  it('reports the index and the box it found', () => {
    const boxes = scatter(1431, 200);
    const found = new PackedRTree(boxes).nearest(vec2(120, -80), 5);
    for (const entry of found) {
      expect(boxes[entry.index]).toEqual(entry.box);
      expect(distanceToBox(entry.box, vec2(120, -80))).toBeCloseTo(entry.distance, 9);
    }
  });

  it('refuses a count below one', () => {
    for (const bad of [0, -1, 2.5]) {
      try {
        new PackedRTree(scatter(1441, 10)).nearest(vec2(0, 0), bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('gives the same answer whatever the node size', () => {
    const boxes = scatter(1451, 700);
    const query = vec2(-410, 260);
    const answers = [2, 5, 9, 40].map((nodeSize) =>
      new PackedRTree(boxes, nodeSize)
        .nearest(query, 8)
        .map((entry) => Number(entry.distance.toFixed(9))),
    );
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  });
});
