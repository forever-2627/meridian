import { require_ } from '../core/errors.js';
import { distance } from '../geometry/vector.js';
import { BinaryHeap } from './heap.js';
import type { RouteGraph, RouteNode } from './graph.js';

/** A walk through the graph, with what it cost and what it took to find. */
export interface Route {
  /** The edges walked, in order. */
  readonly edges: readonly string[];
  /** The nodes passed through, starting with the origin. */
  readonly nodes: readonly string[];
  readonly cost: number;
  /** How many nodes the search settled. A measure of the work, not of the route. */
  readonly settled: number;
  /** Priority comparisons made. Reported so a queue can be measured, not timed. */
  readonly comparisons: number;
}

/** A lower bound on the cost of getting from one node to another. */
export type Estimate = (from: RouteNode, to: RouteNode) => number;

/**
 * A straight line at the cheapest rate in the graph.
 *
 * No walk covers a distance for less than the cheapest cost per metre any edge
 * charges, so the plane distance times that rate never exceeds the true
 * remaining cost. That is what makes it admissible, and an estimate that ever
 * exceeds the truth makes A* return a route that is merely good.
 */
export function straightLineEstimate(graph: RouteGraph): Estimate {
  const rate = graph.cheapestRate();
  return (from: RouteNode, to: RouteNode): number => distance(from.position, to.position) * rate;
}

/** An estimate of nothing, which turns A* back into Dijkstra's algorithm. */
export const noEstimate: Estimate = () => 0;

/** Everything a search from one origin found. */
export interface PathTree {
  readonly origin: string;
  /** The cheapest cost to each node reached. */
  readonly costs: ReadonlyMap<string, number>;
  /** The edge each node was reached by. The origin is absent. */
  readonly arrivedBy: ReadonlyMap<string, string>;
  readonly settled: number;
  readonly comparisons: number;
}

/**
 * The cheapest cost from one node to every node it can reach.
 *
 * One walk of the graph answers every destination. Re-running a single-target
 * search once per destination is the mistake this exists to prevent, and it is
 * an easy one to make because each individual call looks reasonable.
 */
export function shortestPathTree(graph: RouteGraph, origin: string): PathTree {
  graph.node(origin);
  const queue = new BinaryHeap<string>({ key: (id) => id });
  const costs = new Map<string, number>([[origin, 0]]);
  const arrivedBy = new Map<string, string>();
  const settled = new Set<string>();
  queue.push(origin, 0);

  while (queue.size > 0) {
    const entry = queue.pop();
    if (entry === null) break;
    if (settled.has(entry.value)) continue;
    settled.add(entry.value);
    const here = costs.get(entry.value) ?? Infinity;
    for (const edge of graph.from(entry.value)) {
      const candidate = here + edge.cost;
      if (candidate >= (costs.get(edge.to) ?? Infinity)) continue;
      costs.set(edge.to, candidate);
      arrivedBy.set(edge.to, edge.id);
      queue.push(edge.to, candidate);
    }
  }
  return { origin, costs, arrivedBy, settled: settled.size, comparisons: queue.comparisons };
}

/** Walk a tree back from a destination to the origin it was built from. */
export function routeFromTree(graph: RouteGraph, tree: PathTree, to: string): Route | null {
  graph.node(to);
  if (!tree.costs.has(to)) return null;
  const edges: string[] = [];
  const nodes: string[] = [to];
  let cursor = to;
  while (cursor !== tree.origin) {
    const edgeId = tree.arrivedBy.get(cursor);
    if (edgeId === undefined) return null;
    edges.push(edgeId);
    cursor = graph.edge(edgeId).from;
    nodes.push(cursor);
  }
  edges.reverse();
  nodes.reverse();
  return {
    edges,
    nodes,
    cost: tree.costs.get(to) ?? 0,
    settled: tree.settled,
    comparisons: tree.comparisons,
  };
}

/**
 * The cheapest walk from every node that can reach a target, to that target.
 *
 * The same search run along the edges backwards. A cost held here is the cost
 * of getting *to* the target rather than away from the origin, which is what a
 * lower bound on the remaining cost needs and what the backward half of a
 * two-ended search settles.
 */
export function inwardPathTree(graph: RouteGraph, target: string): PathTree {
  graph.node(target);
  const queue = new BinaryHeap<string>({ key: (id) => id });
  const costs = new Map<string, number>([[target, 0]]);
  const arrivedBy = new Map<string, string>();
  const settled = new Set<string>();
  queue.push(target, 0);

  while (queue.size > 0) {
    const entry = queue.pop();
    if (entry === null) break;
    if (settled.has(entry.value)) continue;
    settled.add(entry.value);
    const here = costs.get(entry.value) ?? Infinity;
    for (const edge of graph.to(entry.value)) {
      const candidate = here + edge.cost;
      if (candidate >= (costs.get(edge.from) ?? Infinity)) continue;
      costs.set(edge.from, candidate);
      arrivedBy.set(edge.from, edge.id);
      queue.push(edge.from, candidate);
    }
  }
  return {
    origin: target,
    costs,
    arrivedBy,
    settled: settled.size,
    comparisons: queue.comparisons,
  };
}

/**
 * The cheapest walk between two nodes.
 *
 * Dijkstra's algorithm: a node is settled once, and the cost it is settled with
 * is final. That is exactly what the non-negative cost requirement buys — a node
 * reached again by a dearer path can be dropped without a comparison, because no
 * extension of a walk ever makes it cheaper.
 */
export function shortestPath(graph: RouteGraph, from: string, to: string): Route | null {
  return searchWith(graph, from, to, noEstimate);
}

/**
 * The same walk, found with an estimate of the cost remaining.
 *
 * A* settles fewer nodes than Dijkstra when the estimate says something, and
 * exactly as many when it says nothing. Both return the same route, because an
 * admissible estimate changes the order nodes are settled in and not which of
 * them is settled correctly.
 */
export function shortestPathAStar(
  graph: RouteGraph,
  from: string,
  to: string,
  estimate: Estimate = straightLineEstimate(graph),
): Route | null {
  require_(typeof estimate === 'function', 'MALFORMED_INPUT', 'an estimate must be a function', {});
  return searchWith(graph, from, to, estimate);
}

function searchWith(graph: RouteGraph, from: string, to: string, estimate: Estimate): Route | null {
  const source = graph.node(from);
  const target = graph.node(to);
  const queue = new BinaryHeap<string>({ key: (id) => id });
  const costs = new Map<string, number>([[from, 0]]);
  const arrivedBy = new Map<string, string>();
  const settled = new Set<string>();
  queue.push(from, estimate(source, target));

  while (queue.size > 0) {
    const entry = queue.pop();
    if (entry === null) break;
    if (settled.has(entry.value)) continue;
    settled.add(entry.value);
    if (entry.value === to) break;
    const here = costs.get(entry.value) ?? Infinity;
    for (const edge of graph.from(entry.value)) {
      const candidate = here + edge.cost;
      if (candidate >= (costs.get(edge.to) ?? Infinity)) continue;
      costs.set(edge.to, candidate);
      arrivedBy.set(edge.to, edge.id);
      queue.push(edge.to, candidate + estimate(graph.node(edge.to), target));
    }
  }

  if (!settled.has(to)) return null;
  const tree: PathTree = {
    origin: from,
    costs,
    arrivedBy,
    settled: settled.size,
    comparisons: queue.comparisons,
  };
  return routeFromTree(graph, tree, to);
}
