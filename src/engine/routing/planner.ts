import { require_ } from '../core/errors.js';
import type { RouteGraph } from './graph.js';
import {
  chooseLandmarks,
  landmarkEstimate,
  landmarkTable,
  type LandmarkTable,
} from './landmarks.js';
import { shortestPathAStar, shortestPathTree, type Estimate, type Route } from './search.js';
import { shortestPathBidirectional } from './bidirectional.js';

/** How a planner is set up before it answers anything. */
export interface PlannerOptions {
  /**
   * How many landmarks to place. More landmarks give a tighter bound and cost
   * two searches each to place, so the number is a trade between the time spent
   * before the first query and the work saved on every query after it.
   */
  readonly landmarks?: number;
}

const DEFAULT_LANDMARKS = 8;

/**
 * A graph prepared for repeated routing.
 *
 * The preparation is the point. A single query cannot afford to learn anything
 * about the graph first, so a one-shot search has nothing to go on but the
 * positions of the nodes; a planner that answers thousands of queries can spend
 * a couple of dozen searches up front and hand every one of them a bound worth
 * having. That is what puts a point-to-point search inside the budget in
 * `routing.md`, which a straight line does not reach on any graph whose costs
 * are not proportional to its distances.
 */
export class RoutePlanner {
  readonly graph: RouteGraph;
  private readonly table: LandmarkTable;
  private readonly estimate: Estimate;

  constructor(graph: RouteGraph, options: PlannerOptions = {}) {
    const count = options.landmarks ?? DEFAULT_LANDMARKS;
    require_(
      Number.isInteger(count) && count > 0,
      'MALFORMED_INPUT',
      'a planner needs at least one landmark',
      { landmarks: count },
    );
    this.graph = graph;
    this.table = landmarkTable(graph, chooseLandmarks(graph, count));
    this.estimate = landmarkEstimate(this.table);
  }

  /** The landmarks this planner placed, in the order it placed them. */
  get landmarks(): readonly string[] {
    return this.table.landmarks;
  }

  /** The bound the table gives on the cost from one node to another. */
  lowerBound(from: string, to: string): number {
    return this.estimate(this.graph.node(from), this.graph.node(to));
  }

  /** The cheapest walk between two nodes, guided by the landmarks. */
  route(from: string, to: string): Route | null {
    return shortestPathAStar(this.graph, from, to, this.estimate);
  }

  /**
   * The same walk, searched from both ends instead.
   *
   * Kept alongside rather than replaced by the guided search: the two ends meet
   * without either of them knowing anything about the graph beforehand, so this
   * is what answers a query on a graph the planner has not been built for, and
   * it is the independent check that the guided search is finding the cheapest
   * walk rather than a cheap one.
   */
  routeFromBothEnds(from: string, to: string): Route | null {
    return shortestPathBidirectional(this.graph, from, to);
  }

  /**
   * How many nodes a search with no target at all settles from an origin.
   *
   * The denominator of the budget. Published as a method because a caller
   * checking the budget should not have to know that a targetless search is a
   * shortest-path tree.
   */
  reachCount(from: string): number {
    return shortestPathTree(this.graph, from).settled;
  }
}
