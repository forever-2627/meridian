import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { distance, vec2 } from '../geometry/vector.js';
import { buildGraph, reachableFrom, routeCost, type GraphSpec, type RouteGraph } from './graph.js';
import {
  noEstimate,
  routeFromTree,
  shortestPath,
  shortestPathAStar,
  shortestPathTree,
  straightLineEstimate,
  type Estimate,
} from './search.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const SPACING = 100;

function id(x: number, y: number): string {
  return `${x},${y}`;
}

/**
 * A four-connected grid. Every edge costs its own length by default, which makes
 * the cheapest rate exactly one and the straight-line estimate exactly the plane
 * distance.
 */
function grid(width: number, height: number, cost?: (a: string, b: string) => number): RouteGraph {
  const spec: GraphSpec = {
    nodes: Array.from({ length: width * height }, (_, i) => {
      const x = i % width;
      const y = Math.floor(i / width);
      return { id: id(x, y), position: vec2(x * SPACING, y * SPACING) };
    }),
    edges: [],
  };
  const edges = spec.edges as Array<{
    id: string;
    from: string;
    to: string;
    cost: number;
    shape: ReturnType<typeof vec2>[];
  }>;
  const link = (ax: number, ay: number, bx: number, by: number): void => {
    const a = id(ax, ay);
    const b = id(bx, by);
    const shape = [vec2(ax * SPACING, ay * SPACING), vec2(bx * SPACING, by * SPACING)];
    edges.push({ id: `${a}->${b}`, from: a, to: b, cost: cost ? cost(a, b) : SPACING, shape });
    edges.push({
      id: `${b}->${a}`,
      from: b,
      to: a,
      cost: cost ? cost(b, a) : SPACING,
      shape: [...shape].reverse(),
    });
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x + 1 < width) link(x, y, x + 1, y);
      if (y + 1 < height) link(x, y, x, y + 1);
    }
  }
  return buildGraph(spec);
}

/**
 * A grid with the diagonals linked as well, each at its own length.
 *
 * The straight-line estimate is nearly exact here, because a straight line is
 * something the graph can actually walk. On the four-connected grid above it is
 * not: every route there is a staircase, so the estimate falls short of the real
 * cost by the whole difference between the two metrics.
 */
function octile(width: number, height: number): RouteGraph {
  const nodes = Array.from({ length: width * height }, (_, i) => {
    const x = i % width;
    const y = Math.floor(i / width);
    return { id: id(x, y), position: vec2(x * SPACING, y * SPACING) };
  });
  const edges: Array<{
    id: string;
    from: string;
    to: string;
    cost: number;
    shape: ReturnType<typeof vec2>[];
  }> = [];
  const steps = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (const [dx, dy] of steps) {
        const nx = x + (dx as number);
        const ny = y + (dy as number);
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const here = vec2(x * SPACING, y * SPACING);
        const there = vec2(nx * SPACING, ny * SPACING);
        const cost = distance(here, there);
        edges.push({
          id: `${id(x, y)}=${id(nx, ny)}`,
          from: id(x, y),
          to: id(nx, ny),
          cost,
          shape: [here, there],
        });
        edges.push({
          id: `${id(nx, ny)}=${id(x, y)}`,
          from: id(nx, ny),
          to: id(x, y),
          cost,
          shape: [there, here],
        });
      }
    }
  }
  return buildGraph({ nodes, edges });
}

/** The same graph with every edge turned round, so a tree from t gives costs to t. */
function reversed(graph: RouteGraph): RouteGraph {
  return buildGraph({
    nodes: [...graph.nodes.values()],
    edges: [...graph.edges.values()].map((edge) => ({
      id: edge.id,
      from: edge.to,
      to: edge.from,
      cost: edge.cost,
      shape: [...edge.shape].reverse(),
    })),
  });
}

/** Two components with nothing joining them. */
function split(): RouteGraph {
  return buildGraph({
    nodes: [
      { id: 'a', position: vec2(0, 0) },
      { id: 'b', position: vec2(10, 0) },
      { id: 'far', position: vec2(1000, 0) },
    ],
    edges: [
      { id: 'ab', from: 'a', to: 'b', cost: 10, shape: [vec2(0, 0), vec2(10, 0)] },
      { id: 'ba', from: 'b', to: 'a', cost: 10, shape: [vec2(10, 0), vec2(0, 0)] },
    ],
  });
}

describe('shortestPath', () => {
  it('walks a grid at the cost the geometry implies', () => {
    const route = shortestPath(grid(6, 6), id(0, 0), id(5, 3));
    expect(route?.cost).toBe(8 * SPACING);
    expect(route?.edges).toHaveLength(8);
    expect(route?.nodes).toHaveLength(9);
  });

  it('returns a route whose parts agree with each other', () => {
    const graph = grid(7, 7);
    const route = shortestPath(graph, id(0, 6), id(6, 0));
    expect(route).not.toBeNull();
    const walk = route as NonNullable<typeof route>;
    expect(routeCost(graph, walk.edges)).toBeCloseTo(walk.cost, 9);
    expect(walk.nodes[0]).toBe(id(0, 6));
    expect(walk.nodes[walk.nodes.length - 1]).toBe(id(6, 0));
    for (let i = 0; i < walk.edges.length; i += 1) {
      const edge = graph.edge(walk.edges[i] as string);
      expect(edge.from).toBe(walk.nodes[i]);
      expect(edge.to).toBe(walk.nodes[i + 1]);
    }
  });

  it('gives an empty route from a node to itself', () => {
    const route = shortestPath(grid(3, 3), id(1, 1), id(1, 1));
    expect(route?.cost).toBe(0);
    expect(route?.edges).toEqual([]);
    expect(route?.nodes).toEqual([id(1, 1)]);
  });

  it('returns null when no walk exists', () => {
    expect(shortestPath(split(), 'a', 'far')).toBeNull();
  });

  it('follows a one-way system in one direction only', () => {
    const graph = buildGraph({
      nodes: [
        { id: 'a', position: vec2(0, 0) },
        { id: 'b', position: vec2(100, 0) },
      ],
      edges: [{ id: 'ab', from: 'a', to: 'b', cost: 100, shape: [vec2(0, 0), vec2(100, 0)] }],
    });
    expect(shortestPath(graph, 'a', 'b')?.cost).toBe(100);
    expect(shortestPath(graph, 'b', 'a')).toBeNull();
  });

  it('prefers a long cheap way to a short dear one', () => {
    // The search minimises cost, and the shape takes no part in it. A router
    // that quietly minimised length would take the direct edge here.
    const graph = buildGraph({
      nodes: [
        { id: 'a', position: vec2(0, 0) },
        { id: 'b', position: vec2(1000, 0) },
        { id: 'via', position: vec2(500, 900) },
      ],
      edges: [
        { id: 'direct', from: 'a', to: 'b', cost: 500, shape: [vec2(0, 0), vec2(1000, 0)] },
        { id: 'up', from: 'a', to: 'via', cost: 40, shape: [vec2(0, 0), vec2(500, 900)] },
        { id: 'down', from: 'via', to: 'b', cost: 40, shape: [vec2(500, 900), vec2(1000, 0)] },
      ],
    });
    expect(shortestPath(graph, 'a', 'b')?.edges).toEqual(['up', 'down']);
  });

  it('takes an edge of no cost without looping on it', () => {
    const graph = buildGraph({
      nodes: [
        { id: 'a', position: vec2(0, 0) },
        { id: 'b', position: vec2(0, 0) },
        { id: 'c', position: vec2(100, 0) },
      ],
      edges: [
        { id: 'ab', from: 'a', to: 'b', cost: 0, shape: [vec2(0, 0), vec2(0, 0)] },
        { id: 'ba', from: 'b', to: 'a', cost: 0, shape: [vec2(0, 0), vec2(0, 0)] },
        { id: 'bc', from: 'b', to: 'c', cost: 100, shape: [vec2(0, 0), vec2(100, 0)] },
      ],
    });
    expect(shortestPath(graph, 'a', 'c')?.cost).toBe(100);
  });

  it('settles every node it can reach when the target is the last of them', () => {
    const graph = grid(5, 5);
    const route = shortestPath(graph, id(0, 0), id(4, 4));
    expect(route?.settled).toBe(25);
  });

  it('refuses a node the graph does not hold', () => {
    for (const [from, to] of [
      ['nowhere', id(0, 0)],
      [id(0, 0), 'nowhere'],
    ]) {
      try {
        shortestPath(grid(3, 3), from as string, to as string);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('straightLineEstimate', () => {
  it('is the plane distance when every edge costs its own length', () => {
    const graph = grid(4, 4);
    const estimate = straightLineEstimate(graph);
    const a = graph.node(id(0, 0));
    const b = graph.node(id(3, 2));
    expect(estimate(a, b)).toBeCloseTo(distance(a.position, b.position), 9);
  });

  it('scales with the cheapest rate in the graph', () => {
    // Every edge charges a fifth of its length, so the estimate must too.
    const graph = grid(4, 4, () => SPACING / 5);
    const estimate = straightLineEstimate(graph);
    const a = graph.node(id(0, 0));
    const b = graph.node(id(3, 0));
    expect(estimate(a, b)).toBeCloseTo(distance(a.position, b.position) / 5, 9);
  });

  it('never exceeds the true remaining cost', () => {
    // Admissibility, checked against costs derived independently of the
    // estimate: a tree on the reversed graph gives the real cost to the target
    // from every node that can reach it.
    const next = lcg(3101);
    const graph = grid(9, 9, () => SPACING * (1 + next() * 6));
    const estimate = straightLineEstimate(graph);
    const target = graph.node(id(8, 8));
    const tree = shortestPathTree(reversed(graph), id(8, 8));
    for (const [node, trueCost] of tree.costs) {
      expect(estimate(graph.node(node), target)).toBeLessThanOrEqual(trueCost + 1e-9);
    }
  });

  it('falls well short of the truth where a straight line is not walkable', () => {
    // A limit on the estimate rather than a fault in it: every route on a
    // four-connected grid is a staircase, so the straight line is shorter than
    // anything the graph can actually walk, by the gap between the two metrics.
    const graph = grid(12, 12);
    const estimate = straightLineEstimate(graph);
    const target = graph.node(id(11, 11));
    const tree = shortestPathTree(reversed(graph), id(11, 11));
    let slack = 0;
    for (const [node, trueCost] of tree.costs) {
      if (trueCost === 0) continue;
      slack += estimate(graph.node(node), target) / trueCost;
    }
    expect(slack / (tree.costs.size - 1)).toBeLessThan(0.85);
  });

  it('is zero to a node from itself', () => {
    const graph = grid(3, 3);
    const here = graph.node(id(1, 1));
    expect(straightLineEstimate(graph)(here, here)).toBe(0);
  });

  it('is zero everywhere on a graph with no length to charge for', () => {
    const graph = buildGraph({
      nodes: [
        { id: 'a', position: vec2(0, 0) },
        { id: 'b', position: vec2(0, 0) },
      ],
      edges: [{ id: 'ab', from: 'a', to: 'b', cost: 5, shape: [vec2(0, 0), vec2(0, 0)] }],
    });
    const estimate = straightLineEstimate(graph);
    expect(estimate(graph.node('a'), graph.node('b'))).toBe(0);
  });
});

describe('shortestPathAStar', () => {
  it('finds the same cost as the plain search over many pairs', () => {
    const next = lcg(3201);
    const graph = grid(10, 10, () => SPACING * (1 + next() * 4));
    const pick = lcg(3202);
    for (let trial = 0; trial < 80; trial += 1) {
      const from = id(Math.floor(pick() * 10), Math.floor(pick() * 10));
      const to = id(Math.floor(pick() * 10), Math.floor(pick() * 10));
      const plain = shortestPath(graph, from, to);
      const guided = shortestPathAStar(graph, from, to);
      expect(guided?.cost).toBeCloseTo(plain?.cost as number, 9);
      expect(routeCost(graph, guided?.edges ?? [])).toBeCloseTo(plain?.cost as number, 9);
    }
  });

  it('settles fewer nodes when the estimate says something', () => {
    const graph = octile(15, 15);
    const plain = shortestPath(graph, id(0, 0), id(14, 14));
    const guided = shortestPathAStar(graph, id(0, 0), id(14, 14));
    expect(guided?.cost).toBeCloseTo(plain?.cost as number, 9);
    expect(guided?.settled).toBeLessThan((plain?.settled as number) / 2);
  });

  it('settles exactly as many when the estimate says nothing', () => {
    const graph = grid(11, 11);
    const plain = shortestPath(graph, id(0, 0), id(10, 7));
    const guided = shortestPathAStar(graph, id(0, 0), id(10, 7), noEstimate);
    expect(guided?.settled).toBe(plain?.settled);
    expect(guided?.comparisons).toBe(plain?.comparisons);
    expect(guided?.edges).toEqual(plain?.edges);
  });

  it('never settles more than the plain search does', () => {
    const next = lcg(3211);
    const graph = grid(12, 12, () => SPACING * (1 + next() * 2));
    const pick = lcg(3212);
    for (let trial = 0; trial < 40; trial += 1) {
      const from = id(Math.floor(pick() * 12), Math.floor(pick() * 12));
      const to = id(Math.floor(pick() * 12), Math.floor(pick() * 12));
      const plain = shortestPath(graph, from, to);
      const guided = shortestPathAStar(graph, from, to);
      expect(guided?.settled).toBeLessThanOrEqual(plain?.settled as number);
    }
  });

  it('returns null where the plain search does', () => {
    expect(shortestPathAStar(split(), 'a', 'far')).toBeNull();
  });

  it('can be made to return a dearer route by an estimate that overreaches', () => {
    // Why admissibility is a requirement and not advice. Inflating the same
    // estimate keeps the search well-formed and makes some of its answers wrong.
    const next = lcg(3221);
    const graph = grid(9, 9, () => SPACING * (1 + next() * 9));
    const honest = straightLineEstimate(graph);
    const inflated: Estimate = (a, b) => honest(a, b) * 12;
    const pick = lcg(3222);
    let dearer = 0;
    for (let trial = 0; trial < 60; trial += 1) {
      const from = id(Math.floor(pick() * 9), Math.floor(pick() * 9));
      const to = id(Math.floor(pick() * 9), Math.floor(pick() * 9));
      const best = shortestPath(graph, from, to)?.cost as number;
      const greedy = shortestPathAStar(graph, from, to, inflated)?.cost as number;
      expect(greedy).toBeGreaterThanOrEqual(best - 1e-9);
      if (greedy > best + 1e-9) dearer += 1;
    }
    expect(dearer).toBeGreaterThan(0);
  });

  it('refuses an estimate that is not a function', () => {
    try {
      shortestPathAStar(grid(3, 3), id(0, 0), id(2, 2), 7 as unknown as Estimate);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('shortestPathTree', () => {
  it('gives every reachable node the cost the single-target search gives it', () => {
    const next = lcg(3301);
    const graph = grid(8, 8, () => SPACING * (1 + next() * 3));
    const tree = shortestPathTree(graph, id(0, 0));
    for (const node of graph.nodes.keys()) {
      expect(tree.costs.get(node)).toBeCloseTo(
        shortestPath(graph, id(0, 0), node)?.cost as number,
        9,
      );
    }
  });

  it('reaches exactly what the graph says is reachable', () => {
    const graph = split();
    const tree = shortestPathTree(graph, 'a');
    expect([...tree.costs.keys()].sort()).toEqual([...reachableFrom(graph, 'a')].sort());
    expect(tree.costs.has('far')).toBe(false);
  });

  it('costs the origin nothing and records no edge for it', () => {
    const tree = shortestPathTree(grid(4, 4), id(2, 2));
    expect(tree.costs.get(id(2, 2))).toBe(0);
    expect(tree.arrivedBy.has(id(2, 2))).toBe(false);
    expect(tree.origin).toBe(id(2, 2));
  });

  it('names an edge into every node but the origin', () => {
    const graph = grid(5, 5);
    const tree = shortestPathTree(graph, id(0, 0));
    for (const node of tree.costs.keys()) {
      if (node === id(0, 0)) continue;
      expect(graph.edge(tree.arrivedBy.get(node) as string).to).toBe(node);
    }
  });

  it('answers every destination from one walk of the graph', () => {
    const graph = grid(6, 6);
    const tree = shortestPathTree(graph, id(0, 0));
    for (const target of [id(5, 5), id(0, 5), id(3, 2)]) {
      expect(routeFromTree(graph, tree, target)?.cost).toBeCloseTo(
        shortestPath(graph, id(0, 0), target)?.cost as number,
        9,
      );
    }
  });

  it('refuses an origin the graph does not hold', () => {
    try {
      shortestPathTree(grid(3, 3), 'nowhere');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('routeFromTree', () => {
  it('returns null for a node the tree never reached', () => {
    const graph = split();
    expect(routeFromTree(graph, shortestPathTree(graph, 'a'), 'far')).toBeNull();
  });

  it('returns an empty route for the origin', () => {
    const graph = grid(3, 3);
    const route = routeFromTree(graph, shortestPathTree(graph, id(0, 0)), id(0, 0));
    expect(route?.edges).toEqual([]);
    expect(route?.nodes).toEqual([id(0, 0)]);
  });

  it('refuses a node the graph does not hold', () => {
    const graph = grid(3, 3);
    try {
      routeFromTree(graph, shortestPathTree(graph, id(0, 0)), 'nowhere');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('reported work', () => {
  it('reports the comparisons the queue actually made', () => {
    const small = shortestPath(grid(4, 4), id(0, 0), id(3, 3));
    const large = shortestPath(grid(12, 12), id(0, 0), id(11, 11));
    expect(small?.comparisons).toBeGreaterThan(0);
    expect(large?.comparisons).toBeGreaterThan(small?.comparisons as number);
  });

  it('makes no comparison on a search that settles the origin alone', () => {
    expect(shortestPath(grid(4, 4), id(1, 1), id(1, 1))?.comparisons).toBe(0);
  });

  it('carries the same figures from the tree it was read out of', () => {
    const graph = grid(5, 5);
    const tree = shortestPathTree(graph, id(0, 0));
    const route = routeFromTree(graph, tree, id(4, 4));
    expect(route?.settled).toBe(tree.settled);
    expect(route?.comparisons).toBe(tree.comparisons);
  });
});
