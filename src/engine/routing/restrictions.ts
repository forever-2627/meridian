import { GeoError, require_ } from '../core/errors.js';
import type { Route } from './search.js';
import type { RouteGraph } from './graph.js';

/**
 * A pairing of edges that may not be walked in sequence.
 *
 * Arriving at a node on `from` and leaving it on `to` is forbidden, whatever the
 * costs say. No-left-turn, no-straight-on and no-U-turn are all this shape, and
 * so is a bus gate that only forbids one approach to it.
 *
 * A restriction is a property of the pair, not of either edge, which is why it
 * cannot be folded into a cost on one of them and why a search that honours
 * restrictions has to settle states rather than nodes.
 */
export interface TurnRestriction {
  readonly from: string;
  readonly to: string;
}

export interface RestrictionOptions {
  /**
   * Whether leaving a node by the reverse of the edge arrived on is allowed.
   *
   * Off by default. A U-turn is almost never a legal continuation, and leaving
   * it legal makes every dead end into a shortcut through the network.
   */
  readonly allowUTurns?: boolean;
}

/** A route together with the restrictions that shaped it. */
export interface RestrictedRoute extends Route {
  /** Turns the search was refused, in the order it met them. */
  readonly refused: readonly TurnRestriction[];
}

/** Build a restriction, refusing one that names an edge the graph does not hold. */
export function turnRestriction(graph: RouteGraph, from: string, to: string): TurnRestriction {
  const leaving = graph.edge(from);
  const entering = graph.edge(to);
  require_(
    leaving.to === entering.from,
    'MALFORMED_INPUT',
    'a restriction pairs an edge with one that continues from it',
    { from, to, arrivesAt: leaving.to, leavesFrom: entering.from },
  );
  return { from, to };
}

/** The node a restriction applies at, which is where the two edges meet. */
export function restrictionNode(graph: RouteGraph, restriction: TurnRestriction): string {
  return graph.edge(restriction.from).to;
}

/**
 * Whether leaving on `to` having arrived on `from` reverses the approach.
 *
 * Reversing means ending up where the approach began, which is not quite the
 * same as taking the paired opposite edge: a divided road doubling back on a
 * parallel carriageway is a U-turn in every sense a driver cares about, and this
 * catches it because it compares endpoints rather than edge identity.
 */
export function isUTurn(graph: RouteGraph, from: string, to: string): boolean {
  const arrived = graph.edge(from);
  const leaving = graph.edge(to);
  return arrived.from === leaving.to && arrived.to === leaving.from;
}

/** Every restriction implied by banning U-turns across a whole graph. */
export function uTurnRestrictions(graph: RouteGraph): TurnRestriction[] {
  const found: TurnRestriction[] = [];
  for (const arrived of graph.edges.values()) {
    for (const leaving of graph.from(arrived.to)) {
      if (isUTurn(graph, arrived.id, leaving.id)) found.push({ from: arrived.id, to: leaving.id });
    }
  }
  return found;
}

/**
 * The cheapest walk between two nodes that breaks no restriction.
 *
 * Specified in `routing.md`. Not implemented in this build: what is missing is
 * the search over edge states rather than node states, which is the whole of it
 * — the same node reached by two different edges is two states, because what is
 * legal from it differs, and the cost settled against a node is therefore not
 * final in the way the plain search relies on.
 */
export function shortestPathRestricted(
  graph: RouteGraph,
  from: string,
  to: string,
  restrictions: readonly TurnRestriction[],
  options: RestrictionOptions = {},
): RestrictedRoute | null {
  void graph;
  void from;
  void to;
  void restrictions;
  void options;
  throw new GeoError('NOT_IMPLEMENTED', 'restricted routing is specified but not implemented', {
    specification: 'routing.md, Turn restrictions',
  });
}
