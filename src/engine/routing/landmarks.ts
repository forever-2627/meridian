import { require_ } from '../core/errors.js';
import type { RouteGraph, RouteNode } from './graph.js';
import { inwardPathTree, shortestPathTree, type Estimate } from './search.js';

/**
 * What one landmark knows: the cost of reaching every node from it, and the
 * cost of reaching it from every node.
 *
 * Both directions are kept because the graph is directed. A one-way street
 * makes the cost out and the cost back different numbers, and a table holding
 * only one of them gives a bound that is right in one direction and wrong in
 * the other, which is worse than no bound at all.
 */
export interface LandmarkDistances {
  readonly landmark: string;
  readonly outward: ReadonlyMap<string, number>;
  readonly inward: ReadonlyMap<string, number>;
}

/** The landmarks chosen for a graph, and what each of them knows. */
export interface LandmarkTable {
  readonly landmarks: readonly string[];
  readonly distances: readonly LandmarkDistances[];
}

/**
 * Pick landmarks by pushing each one as far from the others as it will go.
 *
 * The first is the node furthest from an arbitrary start, and each after it is
 * the node whose nearest existing landmark is furthest away. Landmarks bunched
 * together all give nearly the same bound, so the value of the table is in how
 * spread out they are rather than in how many there are; four well placed beat
 * a dozen in a cluster.
 */
export function chooseLandmarks(graph: RouteGraph, count: number): string[] {
  require_(
    Number.isInteger(count) && count > 0,
    'MALFORMED_INPUT',
    'a landmark count must be a positive whole number',
    { count },
  );
  const nodes = [...graph.nodes.keys()];
  require_(nodes.length > 0, 'EMPTY_GEOMETRY', 'a graph with no nodes has no landmarks', {});
  const wanted = Math.min(count, nodes.length);

  const first = farthestFrom(graph, [nodes[0] as string]);
  const chosen = [first];
  while (chosen.length < wanted) {
    const next = farthestFrom(graph, chosen);
    if (chosen.includes(next)) break;
    chosen.push(next);
  }
  return chosen;
}

/**
 * The node furthest from the nearest of a set of starts.
 *
 * Ties go to the first in the graph's own node order, so the choice does not
 * depend on how a map happens to iterate.
 */
function farthestFrom(graph: RouteGraph, starts: readonly string[]): string {
  const nearest = new Map<string, number>();
  for (const start of starts) {
    const tree = shortestPathTree(graph, start);
    for (const [node, cost] of tree.costs) {
      const held = nearest.get(node);
      if (held === undefined || cost < held) nearest.set(node, cost);
    }
  }
  let best = starts[0] as string;
  let bestCost = -1;
  for (const node of graph.nodes.keys()) {
    const cost = nearest.get(node);
    // A node no start can reach is not far away, it is elsewhere: taking it as
    // the furthest would put a landmark where it bounds nothing.
    if (cost === undefined) continue;
    if (cost > bestCost) {
      best = node;
      bestCost = cost;
    }
  }
  return best;
}

/** Work out what each landmark knows. One search out and one in, per landmark. */
export function landmarkTable(graph: RouteGraph, landmarks: readonly string[]): LandmarkTable {
  require_(landmarks.length > 0, 'MALFORMED_INPUT', 'a landmark table needs a landmark', {});
  const distances = landmarks.map((landmark) => {
    graph.node(landmark);
    return {
      landmark,
      outward: shortestPathTree(graph, landmark).costs,
      inward: inwardPathTree(graph, landmark).costs,
    };
  });
  return { landmarks: [...landmarks], distances };
}

/**
 * A lower bound on the cost from one node to another, from a landmark table.
 *
 * Each landmark gives two bounds by the triangle inequality. Going out through
 * the landmark, the cost from here to the target is at least what the landmark
 * costs to reach the target minus what it costs to reach this node; coming back
 * through it, at least what this node costs to reach the landmark minus what the
 * target costs. Both are cost differences rather than distances, so the bound
 * survives a graph whose costs are nothing like its distances — the case a
 * straight line cannot help with, because a motorway and a farm track of the
 * same length are the same length.
 *
 * The largest of the bounds wins, since every one of them is true. A landmark
 * that cannot reach the node, or cannot be reached from it, contributes
 * nothing rather than a bound of nowhere.
 */
export function landmarkEstimate(table: LandmarkTable): Estimate {
  return (from: RouteNode, to: RouteNode): number => {
    let best = 0;
    for (const entry of table.distances) {
      const outHere = entry.outward.get(from.id);
      const outThere = entry.outward.get(to.id);
      if (outHere !== undefined && outThere !== undefined) {
        const bound = outThere - outHere;
        if (bound > best) best = bound;
      }
      const inHere = entry.inward.get(from.id);
      const inThere = entry.inward.get(to.id);
      if (inHere !== undefined && inThere !== undefined) {
        const bound = inHere - inThere;
        if (bound > best) best = bound;
      }
    }
    return best;
  };
}

/** Choose landmarks and build the estimate they support, in one step. */
export function landmarkEstimateFor(graph: RouteGraph, count = 4): Estimate {
  return landmarkEstimate(landmarkTable(graph, chooseLandmarks(graph, count)));
}
