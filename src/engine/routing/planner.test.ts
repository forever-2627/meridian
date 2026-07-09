import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { distance, vec2 } from '../geometry/vector.js';
import { buildGraph, routeCost, type GraphSpec, type RouteGraph } from './graph.js';
import { comparisonBudget } from './heap.js';
import { chooseLandmarks, landmarkEstimate, landmarkTable } from './landmarks.js';
import { RoutePlanner } from './planner.js';
import { shortestPathBidirectional } from './bidirectional.js';
import {
  inwardPathTree,
  shortestPath,
  shortestPathAStar,
  shortestPathTree,
  straightLineEstimate,
} from './search.js';

const SPACING = 100;

function id(x: number, y: number): string {
  return `${x},${y}`;
}

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * A grid of streets with speed limits on them.
 *
 * The graph the budget was written for. Every edge is the same length and they
 * are not the same cost, so distance says nothing about how dear a stretch is
 * and a straight-line bound is weak everywhere: a motorway and a farm track of
 * the same length are the same length.
 */
function streets(width: number, height: number, seed: number): RouteGraph {
  const random = lcg(seed);
  const speeds = new Map<string, number>();
  const spec: GraphSpec = { nodes: [], edges: [] };
  const nodes = spec.nodes as Array<{ id: string; position: ReturnType<typeof vec2> }>;
  const edges = spec.edges as Array<{
    id: string;
    from: string;
    to: string;
    cost: number;
    shape: ReturnType<typeof vec2>[];
  }>;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      nodes.push({ id: id(x, y), position: vec2(x * SPACING, y * SPACING) });
    }
  }
  // One speed per street rather than per block, so the fast ways through run
  // the length of the map the way a real trunk road does.
  const speedOf = (axis: number, line: number): number => {
    const key = `${axis}:${line}`;
    let held = speeds.get(key);
    if (held === undefined) {
      held = random() < 0.12 ? 5 : 1 + random();
      speeds.set(key, held);
    }
    return held;
  };
  const link = (ax: number, ay: number, bx: number, by: number, speed: number): void => {
    const a = id(ax, ay);
    const b = id(bx, by);
    const shape = [vec2(ax * SPACING, ay * SPACING), vec2(bx * SPACING, by * SPACING)];
    edges.push({ id: `${a}->${b}`, from: a, to: b, cost: SPACING / speed, shape });
    edges.push({
      id: `${b}->${a}`,
      from: b,
      to: a,
      cost: SPACING / speed,
      shape: [...shape].reverse(),
    });
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x + 1 < width) link(x, y, x + 1, y, speedOf(0, y));
      if (y + 1 < height) link(x, y, x, y + 1, speedOf(1, x));
    }
  }
  return buildGraph(spec);
}

/** A grid with one-way streets, so the cost out and the cost back differ. */
function oneWayStreets(side: number): RouteGraph {
  const spec: GraphSpec = { nodes: [], edges: [] };
  const nodes = spec.nodes as Array<{ id: string; position: ReturnType<typeof vec2> }>;
  const edges = spec.edges as Array<{
    id: string;
    from: string;
    to: string;
    cost: number;
    shape: ReturnType<typeof vec2>[];
  }>;
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      nodes.push({ id: id(x, y), position: vec2(x * SPACING, y * SPACING) });
    }
  }
  const one = (ax: number, ay: number, bx: number, by: number): void => {
    const a = id(ax, ay);
    const b = id(bx, by);
    edges.push({
      id: `${a}->${b}`,
      from: a,
      to: b,
      cost: SPACING,
      shape: [vec2(ax * SPACING, ay * SPACING), vec2(bx * SPACING, by * SPACING)],
    });
  };
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      // Alternating one-way rows and columns, the way a city centre is laid out.
      if (x + 1 < side) {
        if (y % 2 === 0) one(x, y, x + 1, y);
        else one(x + 1, y, x, y);
      }
      if (y + 1 < side) {
        if (x % 2 === 0) one(x, y, x, y + 1);
        else one(x, y + 1, x, y);
      }
    }
  }
  return buildGraph(spec);
}

describe('inwardPathTree', () => {
  it('costs the way in rather than the way out', () => {
    const graph = oneWayStreets(5);
    const target = id(4, 4);
    const inward = inwardPathTree(graph, target);
    for (const [node, cost] of inward.costs) {
      const outward = shortestPath(graph, node, target);
      expect(outward).not.toBeNull();
      expect(cost).toBeCloseTo((outward as { cost: number }).cost, 9);
    }
  });

  it('reaches a different set from the outward tree on a one-way grid', () => {
    const graph = oneWayStreets(5);
    const middle = id(2, 2);
    const outward = shortestPathTree(graph, middle);
    const inward = inwardPathTree(graph, middle);
    let differs = false;
    for (const [node, cost] of outward.costs) {
      if (inward.costs.get(node) !== cost) differs = true;
    }
    expect(differs).toBe(true);
  });
});

describe('landmark bounds', () => {
  it('never claims more than the walk really costs', () => {
    // Admissibility, checked against the true cost rather than against another
    // bound: an estimate that overshoots anywhere makes A* return a walk that
    // is not the cheapest, and it does it quietly.
    const graph = streets(12, 12, 1234);
    const estimate = landmarkEstimate(landmarkTable(graph, chooseLandmarks(graph, 4)));
    const target = id(11, 7);
    const inward = inwardPathTree(graph, target);
    for (const [node, cost] of inward.costs) {
      expect(estimate(graph.node(node), graph.node(target))).toBeLessThanOrEqual(cost + 1e-9);
    }
  });

  it('stays admissible where the costs run one way only', () => {
    const graph = oneWayStreets(7);
    const estimate = landmarkEstimate(landmarkTable(graph, chooseLandmarks(graph, 4)));
    const target = id(6, 0);
    const inward = inwardPathTree(graph, target);
    for (const [node, cost] of inward.costs) {
      expect(estimate(graph.node(node), graph.node(target))).toBeLessThanOrEqual(cost + 1e-9);
    }
  });

  it('says more than a straight line does when costs are not distances', () => {
    const graph = streets(16, 16, 77);
    const landmarks = landmarkEstimate(landmarkTable(graph, chooseLandmarks(graph, 8)));
    const line = straightLineEstimate(graph);
    const target = graph.node(id(15, 15));
    let tighter = 0;
    let total = 0;
    for (const node of graph.nodes.values()) {
      if (node.id === target.id) continue;
      total += 1;
      if (landmarks(node, target) > line(node, target)) tighter += 1;
    }
    expect(tighter / total).toBeGreaterThan(0.9);
  });

  it('spreads its landmarks out rather than bunching them', () => {
    const graph = streets(14, 14, 909);
    const chosen = chooseLandmarks(graph, 4);
    expect(new Set(chosen).size).toBe(4);
    const apart = chosen.flatMap((a, i) =>
      chosen.slice(i + 1).map((b) => distance(graph.node(a).position, graph.node(b).position)),
    );
    // Every pair further apart than a quarter of the map, which rules out the
    // failure that matters: landmarks in a cluster all give the same bound.
    expect(Math.min(...apart)).toBeGreaterThan((13 * SPACING) / 4);
  });

  it('refuses a landmark count that is not a positive whole number', () => {
    const graph = streets(4, 4, 1);
    try {
      chooseLandmarks(graph, 0);
      throw new Error('expected a failure');
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('searching from both ends', () => {
  it('finds a walk of the same cost as the one-ended search', () => {
    const graph = streets(15, 15, 606);
    for (const [from, to] of [
      [id(0, 0), id(14, 14)],
      [id(3, 11), id(12, 2)],
      [id(7, 7), id(7, 8)],
    ]) {
      const one = shortestPath(graph, from as string, to as string);
      const both = shortestPathBidirectional(graph, from as string, to as string);
      expect(both).not.toBeNull();
      expect((both as { cost: number }).cost).toBeCloseTo((one as { cost: number }).cost, 9);
    }
  });

  it('returns a walk that really is a walk', () => {
    const graph = streets(12, 12, 4);
    const route = shortestPathBidirectional(graph, id(0, 11), id(11, 0));
    expect(route).not.toBeNull();
    const walk = route as NonNullable<typeof route>;
    expect(walk.nodes[0]).toBe(id(0, 11));
    expect(walk.nodes[walk.nodes.length - 1]).toBe(id(11, 0));
    expect(routeCost(graph, walk.edges)).toBeCloseTo(walk.cost, 9);
    for (let i = 0; i < walk.edges.length; i += 1) {
      const edge = graph.edge(walk.edges[i] as string);
      expect(edge.from).toBe(walk.nodes[i]);
      expect(edge.to).toBe(walk.nodes[i + 1]);
    }
  });

  it('settles fewer nodes than the one-ended search', () => {
    const graph = streets(20, 20, 4242);
    const one = shortestPath(graph, id(0, 0), id(19, 19));
    const both = shortestPathBidirectional(graph, id(0, 0), id(19, 19));
    expect((both as { settled: number }).settled).toBeLessThan(
      (one as { settled: number }).settled,
    );
  });

  it('costs nothing to route a node to itself', () => {
    const graph = streets(5, 5, 8);
    const route = shortestPathBidirectional(graph, id(2, 2), id(2, 2));
    expect(route).toEqual({ edges: [], nodes: [id(2, 2)], cost: 0, settled: 1, comparisons: 0 });
  });

  it('reports nothing when the two ends cannot meet', () => {
    const graph = buildGraph({
      nodes: [
        { id: 'a', position: vec2(0, 0) },
        { id: 'b', position: vec2(100, 0) },
      ],
      edges: [],
    });
    expect(shortestPathBidirectional(graph, 'a', 'b')).toBeNull();
  });
});

describe('the budget in routing.md', () => {
  const graph = streets(40, 40, 4242);
  const planner = new RoutePlanner(graph, { landmarks: 8 });

  it('finds the same walk the plain search finds', () => {
    for (const [from, to] of [
      [id(0, 0), id(39, 39)],
      [id(0, 39), id(39, 0)],
      [id(11, 4), id(28, 33)],
      [id(20, 20), id(21, 20)],
    ]) {
      const plain = shortestPath(graph, from as string, to as string);
      const guided = planner.route(from as string, to as string);
      expect(guided).not.toBeNull();
      expect((guided as { cost: number }).cost).toBeCloseTo((plain as { cost: number }).cost, 9);
    }
  });

  it('settles at most a quarter of what a targetless search settles', () => {
    const reach = planner.reachCount(id(0, 0));
    expect(reach).toBe(1600);
    for (const to of [id(39, 39), id(39, 0), id(20, 31), id(5, 34)]) {
      const guided = planner.route(id(0, 0), to);
      expect((guided as { settled: number }).settled).toBeLessThanOrEqual(reach / 4);
    }
  });

  it('makes at most four n log n comparisons for the n it settles', () => {
    for (const [from, to] of [
      [id(0, 0), id(39, 39)],
      [id(2, 37), id(37, 2)],
      [id(19, 0), id(19, 39)],
    ]) {
      const guided = planner.route(from as string, to as string) as {
        settled: number;
        comparisons: number;
      };
      expect(guided.comparisons).toBeLessThanOrEqual(comparisonBudget(guided.settled));
    }
  });

  it('holds the comparison budget for the targetless search too', () => {
    const tree = shortestPathTree(graph, id(0, 0));
    expect(tree.comparisons).toBeLessThanOrEqual(comparisonBudget(tree.settled));
  });

  it('is not met by the straight-line estimate, which is why the table exists', () => {
    // The measurement the budget was written against. Distance is a poor guide
    // to cost here, so the straight line prunes almost nothing.
    const reach = planner.reachCount(id(0, 0));
    const line = shortestPathAStar(graph, id(0, 0), id(39, 39), straightLineEstimate(graph));
    expect((line as { settled: number }).settled).toBeGreaterThan(reach / 4);
  });

  it('gives a bound no larger than the walk it bounds', () => {
    const route = planner.route(id(0, 0), id(39, 39)) as { cost: number };
    expect(planner.lowerBound(id(0, 0), id(39, 39))).toBeLessThanOrEqual(route.cost + 1e-9);
  });

  it('refuses to be built without a landmark', () => {
    try {
      new RoutePlanner(graph, { landmarks: 0 });
      throw new Error('expected a failure');
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});
