import { require_ } from '../core/errors.js';
import { polylineLength } from '../geometry/segment.js';
import { sameVec, type Vec2 } from '../geometry/vector.js';

/** A junction. */
export interface RouteNode {
  readonly id: string;
  readonly position: Vec2;
}

/**
 * A stretch of road, in one direction.
 *
 * A two-way street is two edges. Building it as one edge with a flag makes a
 * one-way system unrepresentable, and by the time that matters the graph is
 * load-bearing and every consumer has to change with it.
 */
export interface RouteEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** Whatever the caller is minimising. Finite and not negative. */
  readonly cost: number;
  /** The geometry between the endpoints. Takes no part in the search. */
  readonly shape: readonly Vec2[];
}

export interface GraphSpec {
  readonly nodes: readonly RouteNode[];
  readonly edges: readonly RouteEdge[];
}

/**
 * A directed graph of junctions and roads.
 *
 * Built once and not modified. A router runs many searches against one graph and
 * an edit would invalidate the adjacency lists mid-search, so changing the road
 * network means building another graph.
 */
export class RouteGraph {
  readonly nodes: ReadonlyMap<string, RouteNode>;
  readonly edges: ReadonlyMap<string, RouteEdge>;
  private readonly outgoing: ReadonlyMap<string, readonly RouteEdge[]>;
  private readonly incoming: ReadonlyMap<string, readonly RouteEdge[]>;
  private readonly lengths: ReadonlyMap<string, number>;

  constructor(spec: GraphSpec) {
    const nodes = new Map<string, RouteNode>();
    for (const node of spec.nodes) {
      require_(!nodes.has(node.id), 'MALFORMED_INPUT', 'two nodes share an id', { id: node.id });
      require_(
        Number.isFinite(node.position.x) && Number.isFinite(node.position.y),
        'MALFORMED_INPUT',
        'a node position must be finite',
        { id: node.id },
      );
      nodes.set(node.id, node);
    }

    const edges = new Map<string, RouteEdge>();
    const out = new Map<string, RouteEdge[]>();
    const into = new Map<string, RouteEdge[]>();
    const lengths = new Map<string, number>();
    for (const edge of spec.edges) {
      require_(!edges.has(edge.id), 'MALFORMED_INPUT', 'two edges share an id', { id: edge.id });
      // A dangling edge is otherwise found only when a search happens to reach
      // it, which turns a data error into an intermittent one.
      require_(nodes.has(edge.from), 'MALFORMED_INPUT', 'an edge starts at an unknown node', {
        id: edge.id,
        from: edge.from,
      });
      require_(nodes.has(edge.to), 'MALFORMED_INPUT', 'an edge ends at an unknown node', {
        id: edge.id,
        to: edge.to,
      });
      require_(
        Number.isFinite(edge.cost) && edge.cost >= 0,
        'MALFORMED_INPUT',
        'an edge cost must be finite and not negative',
        { id: edge.id, cost: edge.cost },
      );
      require_(edge.shape.length >= 2, 'EMPTY_GEOMETRY', 'an edge shape needs two points', {
        id: edge.id,
        points: edge.shape.length,
      });
      edges.set(edge.id, edge);
      lengths.set(edge.id, polylineLength(edge.shape));
      const fromList = out.get(edge.from);
      if (fromList === undefined) out.set(edge.from, [edge]);
      else fromList.push(edge);
      const toList = into.get(edge.to);
      if (toList === undefined) into.set(edge.to, [edge]);
      else toList.push(edge);
    }

    this.nodes = nodes;
    this.edges = edges;
    this.outgoing = out;
    this.incoming = into;
    this.lengths = lengths;
  }

  get nodeCount(): number {
    return this.nodes.size;
  }

  get edgeCount(): number {
    return this.edges.size;
  }

  /** Whether a node id is in the graph. */
  hasNode(id: string): boolean {
    return this.nodes.has(id);
  }

  /** A node, refusing an id the graph does not hold. */
  node(id: string): RouteNode {
    const node = this.nodes.get(id);
    require_(node !== undefined, 'MALFORMED_INPUT', 'no such node', { id });
    return node;
  }

  /** An edge, refusing an id the graph does not hold. */
  edge(id: string): RouteEdge {
    const edge = this.edges.get(id);
    require_(edge !== undefined, 'MALFORMED_INPUT', 'no such edge', { id });
    return edge;
  }

  /** The edges leaving a node, in the order they were given. */
  from(id: string): readonly RouteEdge[] {
    return this.outgoing.get(id) ?? [];
  }

  /** The edges arriving at a node, in the order they were given. */
  to(id: string): readonly RouteEdge[] {
    return this.incoming.get(id) ?? [];
  }

  /** How many edges touch a node, counting both directions. */
  degreeOf(id: string): number {
    return this.from(id).length + this.to(id).length;
  }

  /** The nodes an edge leads to from here, without repeats. */
  neighbours(id: string): readonly string[] {
    const seen = new Set<string>();
    for (const edge of this.from(id)) seen.add(edge.to);
    return [...seen];
  }

  /** The length of an edge's shape, in the plane. */
  lengthOf(edge: RouteEdge): number {
    return this.lengths.get(edge.id) ?? polylineLength(edge.shape);
  }

  /**
   * The edge running the other way between the same pair of nodes, if there is
   * one. Used to recognise a U-turn, which is a pairing rather than a cost.
   */
  reverseOf(edge: RouteEdge): RouteEdge | null {
    for (const candidate of this.from(edge.to)) {
      if (candidate.to === edge.from) return candidate;
    }
    return null;
  }

  /**
   * The smallest cost per metre any edge charges.
   *
   * This is what makes a straight-line estimate admissible: no walk can cover a
   * distance for less than the cheapest rate in the graph, so distance times
   * this rate never exceeds the true remaining cost. Edges of no length are left
   * out — they charge an infinite rate and would drive the minimum to zero for
   * every other edge to no purpose.
   */
  cheapestRate(): number {
    let best = Infinity;
    for (const edge of this.edges.values()) {
      const length = this.lengthOf(edge);
      if (length <= 0) continue;
      const rate = edge.cost / length;
      if (rate < best) best = rate;
    }
    return Number.isFinite(best) ? best : 0;
  }
}

/** Build a graph, checking it holds together. */
export function buildGraph(spec: GraphSpec): RouteGraph {
  return new RouteGraph(spec);
}

/**
 * The geometry of a walk, as one polyline.
 *
 * A point repeated where two edges meet is dropped, so the result is a line
 * rather than a line with a stutter at every junction — which matters to
 * simplification and to length, both of which count vertices.
 */
export function routeShape(graph: RouteGraph, edgeIds: readonly string[]): readonly Vec2[] {
  const out: Vec2[] = [];
  for (const id of edgeIds) {
    for (const point of graph.edge(id).shape) {
      const last = out[out.length - 1];
      if (last !== undefined && sameVec(last, point)) continue;
      out.push(point);
    }
  }
  return out;
}

/** The length of a walk in the plane, which is not in general its cost. */
export function routeLength(graph: RouteGraph, edgeIds: readonly string[]): number {
  let total = 0;
  for (const id of edgeIds) total += graph.lengthOf(graph.edge(id));
  return total;
}

/** The cost of a walk. */
export function routeCost(graph: RouteGraph, edgeIds: readonly string[]): number {
  let total = 0;
  for (const id of edgeIds) total += graph.edge(id).cost;
  return total;
}

/** Every node reachable from a starting node, ignoring cost. */
export function reachableFrom(graph: RouteGraph, start: string): readonly string[] {
  graph.node(start);
  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    for (const edge of graph.from(id)) {
      if (seen.has(edge.to)) continue;
      seen.add(edge.to);
      stack.push(edge.to);
    }
  }
  return [...seen];
}
