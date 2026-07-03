import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { vec2, type Vec2 } from '../geometry/vector.js';
import {
  buildGraph,
  reachableFrom,
  routeCost,
  routeLength,
  routeShape,
  type GraphSpec,
  type RouteEdge,
} from './graph.js';

function node(id: string, x: number, y: number): { id: string; position: Vec2 } {
  return { id, position: vec2(x, y) };
}

function edge(
  id: string,
  from: string,
  to: string,
  cost: number,
  shape: readonly Vec2[],
): RouteEdge {
  return { id, from, to, cost, shape };
}

/** A square with a diagonal, every road one-way in the direction named. */
const SQUARE: GraphSpec = {
  nodes: [node('a', 0, 0), node('b', 100, 0), node('c', 100, 100), node('d', 0, 100)],
  edges: [
    edge('ab', 'a', 'b', 100, [vec2(0, 0), vec2(100, 0)]),
    edge('bc', 'b', 'c', 100, [vec2(100, 0), vec2(100, 100)]),
    edge('cd', 'c', 'd', 100, [vec2(100, 100), vec2(0, 100)]),
    edge('da', 'd', 'a', 100, [vec2(0, 100), vec2(0, 0)]),
    edge('ac', 'a', 'c', 200, [vec2(0, 0), vec2(50, 20), vec2(100, 100)]),
  ],
};

describe('buildGraph', () => {
  it('holds what it was given', () => {
    const graph = buildGraph(SQUARE);
    expect(graph.nodeCount).toBe(4);
    expect(graph.edgeCount).toBe(5);
    expect(graph.node('b').position).toEqual(vec2(100, 0));
    expect(graph.edge('ac').cost).toBe(200);
  });

  it('indexes the edges both ways', () => {
    const graph = buildGraph(SQUARE);
    expect(graph.from('a').map((e) => e.id)).toEqual(['ab', 'ac']);
    expect(graph.to('c').map((e) => e.id)).toEqual(['bc', 'ac']);
    expect(graph.from('nowhere')).toEqual([]);
    expect(graph.degreeOf('a')).toBe(3);
  });

  it('lists neighbours without repeats', () => {
    const graph = buildGraph({
      nodes: [node('a', 0, 0), node('b', 10, 0)],
      edges: [
        edge('one', 'a', 'b', 10, [vec2(0, 0), vec2(10, 0)]),
        edge('two', 'a', 'b', 20, [vec2(0, 0), vec2(5, 5), vec2(10, 0)]),
      ],
    });
    expect(graph.neighbours('a')).toEqual(['b']);
  });

  it('measures an edge by its shape, not by its endpoints', () => {
    const graph = buildGraph(SQUARE);
    const straight = Math.hypot(100, 100);
    expect(graph.lengthOf(graph.edge('ac'))).toBeGreaterThan(straight);
    expect(graph.lengthOf(graph.edge('ab'))).toBeCloseTo(100, 9);
  });

  it('finds the edge running the other way, and nothing when there is none', () => {
    const graph = buildGraph({
      nodes: [node('a', 0, 0), node('b', 10, 0)],
      edges: [
        edge('there', 'a', 'b', 10, [vec2(0, 0), vec2(10, 0)]),
        edge('back', 'b', 'a', 10, [vec2(10, 0), vec2(0, 0)]),
      ],
    });
    expect(graph.reverseOf(graph.edge('there'))?.id).toBe('back');
    expect(buildGraph(SQUARE).reverseOf(buildGraph(SQUARE).edge('ab'))).toBeNull();
  });

  it('reports the cheapest cost per metre', () => {
    const graph = buildGraph({
      nodes: [node('a', 0, 0), node('b', 100, 0), node('c', 200, 0)],
      edges: [
        edge('slow', 'a', 'b', 300, [vec2(0, 0), vec2(100, 0)]),
        edge('fast', 'b', 'c', 50, [vec2(100, 0), vec2(200, 0)]),
      ],
    });
    expect(graph.cheapestRate()).toBeCloseTo(0.5, 9);
  });

  it('ignores edges of no length when finding the cheapest rate', () => {
    const graph = buildGraph({
      nodes: [node('a', 0, 0), node('b', 100, 0)],
      edges: [
        edge('real', 'a', 'b', 200, [vec2(0, 0), vec2(100, 0)]),
        edge('stub', 'b', 'a', 5, [vec2(100, 0), vec2(100, 0)]),
      ],
    });
    expect(graph.cheapestRate()).toBeCloseTo(2, 9);
  });

  it('reports a rate of zero for a graph with no length in it', () => {
    const graph = buildGraph({
      nodes: [node('a', 0, 0)],
      edges: [edge('loop', 'a', 'a', 1, [vec2(0, 0), vec2(0, 0)])],
    });
    expect(graph.cheapestRate()).toBe(0);
  });

  it('refuses an edge naming a node it does not hold', () => {
    for (const bad of [
      { ...SQUARE, edges: [edge('x', 'a', 'ghost', 1, [vec2(0, 0), vec2(1, 1)])] },
      { ...SQUARE, edges: [edge('x', 'ghost', 'a', 1, [vec2(0, 0), vec2(1, 1)])] },
    ]) {
      try {
        buildGraph(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('refuses a duplicate id', () => {
    for (const bad of [
      { ...SQUARE, nodes: [...SQUARE.nodes, node('a', 5, 5)] },
      { ...SQUARE, edges: [...SQUARE.edges, edge('ab', 'a', 'b', 1, [vec2(0, 0), vec2(1, 0)])] },
    ]) {
      try {
        buildGraph(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('refuses a cost that would let a path get cheaper by growing', () => {
    for (const cost of [-1, Number.NaN, Infinity]) {
      try {
        buildGraph({
          nodes: [node('a', 0, 0), node('b', 1, 0)],
          edges: [edge('x', 'a', 'b', cost, [vec2(0, 0), vec2(1, 0)])],
        });
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('refuses an edge with no shape to draw', () => {
    try {
      buildGraph({
        nodes: [node('a', 0, 0), node('b', 1, 0)],
        edges: [edge('x', 'a', 'b', 1, [vec2(0, 0)])],
      });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });

  it('refuses a node position that is not finite', () => {
    try {
      buildGraph({ nodes: [{ id: 'a', position: { x: Number.NaN, y: 0 } }], edges: [] });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a lookup of something it does not hold', () => {
    const graph = buildGraph(SQUARE);
    for (const build of [() => graph.node('ghost'), () => graph.edge('ghost')]) {
      try {
        build();
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
    expect(graph.hasNode('ghost')).toBe(false);
  });
});

describe('routeShape', () => {
  it('joins the shapes without stuttering at the junctions', () => {
    const graph = buildGraph(SQUARE);
    const shape = routeShape(graph, ['ab', 'bc']);
    expect(shape).toEqual([vec2(0, 0), vec2(100, 0), vec2(100, 100)]);
  });

  it('keeps every bend of every edge', () => {
    const graph = buildGraph(SQUARE);
    expect(routeShape(graph, ['ac'])).toHaveLength(3);
  });

  it('is empty for an empty walk', () => {
    expect(routeShape(buildGraph(SQUARE), [])).toEqual([]);
  });

  it('measures the same length as the edges it joins', () => {
    const graph = buildGraph(SQUARE);
    expect(routeLength(graph, ['ab', 'bc', 'cd'])).toBeCloseTo(300, 9);
    expect(routeCost(graph, ['ab', 'bc', 'cd'])).toBe(300);
  });

  it('separates cost from length', () => {
    const graph = buildGraph(SQUARE);
    expect(routeCost(graph, ['ac'])).toBe(200);
    expect(routeLength(graph, ['ac'])).toBeCloseTo(Math.hypot(50, 20) + Math.hypot(50, 80), 9);
  });
});

describe('reachableFrom', () => {
  it('finds everything the one-way system allows', () => {
    expect(new Set(reachableFrom(buildGraph(SQUARE), 'a'))).toEqual(new Set(['a', 'b', 'c', 'd']));
  });

  it('respects the direction of travel', () => {
    const graph = buildGraph({
      nodes: [node('a', 0, 0), node('b', 1, 0), node('c', 2, 0)],
      edges: [
        edge('ab', 'a', 'b', 1, [vec2(0, 0), vec2(1, 0)]),
        edge('cb', 'c', 'b', 1, [vec2(2, 0), vec2(1, 0)]),
      ],
    });
    expect(new Set(reachableFrom(graph, 'a'))).toEqual(new Set(['a', 'b']));
    expect(reachableFrom(graph, 'b')).toEqual(['b']);
  });

  it('refuses a start it does not hold', () => {
    try {
      reachableFrom(buildGraph(SQUARE), 'ghost');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});
