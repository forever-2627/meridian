import { GeoError } from '../core/errors.js';
import type { Vec2 } from '../geometry/vector.js';
import type { RouteGraph } from './graph.js';

/** How far along an edge the boundary of a budget falls. */
export interface BoundaryCut {
  readonly edge: string;
  /** The fraction of the edge's cost lying inside the budget, between 0 and 1. */
  readonly fraction: number;
  /** Where that fraction puts the boundary on the edge's own shape. */
  readonly point: Vec2;
}

/** Everything reachable within a budget, and where the budget runs out. */
export interface Isochrone {
  readonly origin: string;
  readonly budget: number;
  /** Nodes reachable within the budget, with what it costs to reach each. */
  readonly within: ReadonlyMap<string, number>;
  /** The edges the boundary crosses, and where along each it crosses. */
  readonly boundary: readonly BoundaryCut[];
}

/**
 * Cut a shortest-path tree at a budget.
 *
 * Specified in `routing.md`. Not implemented in this build. The tree it needs
 * already exists; what is missing is the cut — deciding which edges cross the
 * boundary, and interpolating the crossing point along each one's shape.
 *
 * The fraction is by cost and not by length, which is the part that has to be
 * got right rather than merely written. A road that is slow for its length is
 * crossed by the boundary earlier along its shape than a fast one of the same
 * length, and interpolating by length puts the boundary in the wrong place on
 * exactly the roads that make a boundary worth drawing.
 */
export function isochrone(graph: RouteGraph, origin: string, budget: number): Isochrone {
  void graph;
  void origin;
  void budget;
  throw new GeoError('NOT_IMPLEMENTED', 'isochrones are specified but not implemented', {
    specification: 'routing.md, Many destinations at once',
  });
}
