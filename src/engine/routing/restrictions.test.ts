import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { vec2 } from '../geometry/vector.js';
import { buildGraph, type RouteGraph } from './graph.js';
import { isUTurn, restrictionNode, turnRestriction, uTurnRestrictions } from './restrictions.js';

/** A crossroads: four arms meeting at the middle, each a two-way pair. */
function crossroads(): RouteGraph {
  const arms: Array<[string, number, number]> = [
    ['n', 0, 100],
    ['e', 100, 0],
    ['s', 0, -100],
    ['w', -100, 0],
  ];
  return buildGraph({
    nodes: [
      { id: 'mid', position: vec2(0, 0) },
      ...arms.map(([name, x, y]) => ({ id: name, position: vec2(x, y) })),
    ],
    edges: arms.flatMap(([name, x, y]) => [
      {
        id: `${name}-in`,
        from: name,
        to: 'mid',
        cost: 100,
        shape: [vec2(x, y), vec2(0, 0)],
      },
      {
        id: `${name}-out`,
        from: 'mid',
        to: name,
        cost: 100,
        shape: [vec2(0, 0), vec2(x, y)],
      },
    ]),
  });
}

describe('turnRestriction', () => {
  it('pairs an arrival with a departure', () => {
    expect(turnRestriction(crossroads(), 'n-in', 'w-out')).toEqual({ from: 'n-in', to: 'w-out' });
  });

  it('refuses a pair that does not meet', () => {
    try {
      turnRestriction(crossroads(), 'n-out', 'w-out');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses an edge the graph does not hold', () => {
    try {
      turnRestriction(crossroads(), 'n-in', 'nowhere');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('names the node the two edges meet at', () => {
    const graph = crossroads();
    expect(restrictionNode(graph, turnRestriction(graph, 'e-in', 's-out'))).toBe('mid');
  });
});

describe('isUTurn', () => {
  it('sees a departure that reverses the approach', () => {
    expect(isUTurn(crossroads(), 'n-in', 'n-out')).toBe(true);
  });

  it('does not see one in a turn that goes elsewhere', () => {
    const graph = crossroads();
    for (const arm of ['e-out', 's-out', 'w-out']) {
      expect(isUTurn(graph, 'n-in', arm)).toBe(false);
    }
  });

  it('compares endpoints rather than edge identity', () => {
    // A divided road doubling back on the parallel carriageway is a U-turn to
    // every driver, and the two edges are not each other's stored opposite.
    const graph = buildGraph({
      nodes: [
        { id: 'a', position: vec2(0, 0) },
        { id: 'b', position: vec2(100, 0) },
      ],
      edges: [
        { id: 'north', from: 'a', to: 'b', cost: 100, shape: [vec2(0, 4), vec2(100, 4)] },
        { id: 'south', from: 'b', to: 'a', cost: 100, shape: [vec2(100, -4), vec2(0, -4)] },
      ],
    });
    expect(isUTurn(graph, 'north', 'south')).toBe(true);
  });
});

describe('uTurnRestrictions', () => {
  it('finds two for every arm of a crossroads', () => {
    // Two, not one. An arm can be doubled back on at the junction and again at
    // its far end, and a dead end is turned round at exactly that far end.
    const found = uTurnRestrictions(crossroads());
    expect(found).toHaveLength(8);
    for (const restriction of found) {
      expect(restriction.from.slice(0, 1)).toBe(restriction.to.slice(0, 1));
    }
    expect(found).toContainEqual({ from: 'n-in', to: 'n-out' });
    expect(found).toContainEqual({ from: 'n-out', to: 'n-in' });
  });

  it('finds none on a one-way system', () => {
    const graph = buildGraph({
      nodes: [
        { id: 'a', position: vec2(0, 0) },
        { id: 'b', position: vec2(100, 0) },
        { id: 'c', position: vec2(100, 100) },
      ],
      edges: [
        { id: 'ab', from: 'a', to: 'b', cost: 100, shape: [vec2(0, 0), vec2(100, 0)] },
        { id: 'bc', from: 'b', to: 'c', cost: 100, shape: [vec2(100, 0), vec2(100, 100)] },
      ],
    });
    expect(uTurnRestrictions(graph)).toEqual([]);
  });

  it('pairs every restriction it finds with edges that actually meet', () => {
    const graph = crossroads();
    for (const restriction of uTurnRestrictions(graph)) {
      expect(graph.edge(restriction.from).to).toBe(graph.edge(restriction.to).from);
    }
  });
});
