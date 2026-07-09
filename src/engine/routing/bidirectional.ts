import type { RouteGraph } from './graph.js';
import { BinaryHeap } from './heap.js';
import type { Route } from './search.js';

/** One end of a two-ended search: what it has reached and how it got there. */
interface Frontier {
  readonly queue: BinaryHeap<string>;
  readonly costs: Map<string, number>;
  readonly arrivedBy: Map<string, string>;
  readonly settled: Set<string>;
}

function frontier(origin: string): Frontier {
  const queue = new BinaryHeap<string>({ key: (id) => id });
  queue.push(origin, 0);
  return {
    queue,
    costs: new Map<string, number>([[origin, 0]]),
    arrivedBy: new Map<string, string>(),
    settled: new Set<string>(),
  };
}

/**
 * The cheapest walk between two nodes, searched from both ends at once.
 *
 * A search out from the origin spreads over everything cheaper than the answer;
 * two searches, one from each end, each spread over everything cheaper than half
 * of it, and the halves are what meet in the middle. On a graph where the cost
 * of reaching a node grows with the area covered, that is the difference
 * between settling a disc and settling two discs of half the radius.
 *
 * The subtle part is when to stop. The two ends meeting is not the answer: the
 * first node both have settled is on *a* walk between them and usually not on
 * the cheapest one, because the cheapest walk can pass through a node that
 * neither end has settled yet. What is safe is comparing the best walk found so
 * far against the sum of the two frontiers' next priorities, since no walk still
 * to be discovered can cost less than that sum. When the sum catches the best,
 * nothing cheaper is left to find.
 */
export function shortestPathBidirectional(
  graph: RouteGraph,
  from: string,
  to: string,
): Route | null {
  graph.node(from);
  graph.node(to);
  if (from === to) {
    return { edges: [], nodes: [from], cost: 0, settled: 1, comparisons: 0 };
  }

  const forward = frontier(from);
  const backward = frontier(to);
  let best = Infinity;
  let meeting: string | null = null;

  const consider = (node: string): void => {
    const out = forward.costs.get(node);
    const back = backward.costs.get(node);
    if (out === undefined || back === undefined) return;
    if (out + back < best) {
      best = out + back;
      meeting = node;
    }
  };

  while (forward.queue.size > 0 && backward.queue.size > 0) {
    const nextOut = forward.queue.peek();
    const nextBack = backward.queue.peek();
    if (nextOut === null || nextBack === null) break;
    if (nextOut.priority + nextBack.priority >= best) break;

    // Advance whichever end is currently cheaper, which keeps the two frontiers
    // at about the same cost and so at about the same size.
    if (nextOut.priority <= nextBack.priority) {
      const entry = forward.queue.pop();
      if (entry === null) break;
      if (!forward.settled.has(entry.value)) {
        forward.settled.add(entry.value);
        const here = forward.costs.get(entry.value) ?? Infinity;
        for (const edge of graph.from(entry.value)) {
          const candidate = here + edge.cost;
          if (candidate >= (forward.costs.get(edge.to) ?? Infinity)) continue;
          forward.costs.set(edge.to, candidate);
          forward.arrivedBy.set(edge.to, edge.id);
          forward.queue.push(edge.to, candidate);
          consider(edge.to);
        }
        consider(entry.value);
      }
    } else {
      const entry = backward.queue.pop();
      if (entry === null) break;
      if (!backward.settled.has(entry.value)) {
        backward.settled.add(entry.value);
        const here = backward.costs.get(entry.value) ?? Infinity;
        for (const edge of graph.to(entry.value)) {
          const candidate = here + edge.cost;
          if (candidate >= (backward.costs.get(edge.from) ?? Infinity)) continue;
          backward.costs.set(edge.from, candidate);
          backward.arrivedBy.set(edge.from, edge.id);
          backward.queue.push(edge.from, candidate);
          consider(edge.from);
        }
        consider(entry.value);
      }
    }
  }

  const settled = forward.settled.size + backward.settled.size;
  const comparisons = forward.queue.comparisons + backward.queue.comparisons;
  if (meeting === null) return null;

  const edges: string[] = [];
  const nodes: string[] = [];
  let cursor: string = meeting;
  nodes.push(cursor);
  while (cursor !== from) {
    const edgeId = forward.arrivedBy.get(cursor);
    if (edgeId === undefined) return null;
    edges.push(edgeId);
    cursor = graph.edge(edgeId).from;
    nodes.push(cursor);
  }
  edges.reverse();
  nodes.reverse();

  cursor = meeting;
  while (cursor !== to) {
    const edgeId = backward.arrivedBy.get(cursor);
    if (edgeId === undefined) return null;
    edges.push(edgeId);
    cursor = graph.edge(edgeId).to;
    nodes.push(cursor);
  }

  return { edges, nodes, cost: best, settled, comparisons };
}
