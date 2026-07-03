import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { LinearQueue } from './queue.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('LinearQueue', () => {
  it('holds nothing when it is new', () => {
    const queue = new LinearQueue<string>();
    expect(queue.size).toBe(0);
    expect(queue.pop()).toBeNull();
    expect(queue.peek()).toBeNull();
    expect(queue.comparisons).toBe(0);
  });

  it('gives up its cheapest item first', () => {
    const queue = new LinearQueue<string>();
    queue.push('c', 30);
    queue.push('a', 10);
    queue.push('d', 40);
    queue.push('b', 20);
    expect([queue.pop(), queue.pop(), queue.pop(), queue.pop()].map((e) => e?.value)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
    expect(queue.pop()).toBeNull();
  });

  it('reports the priority alongside the value', () => {
    const queue = new LinearQueue<number>();
    queue.push(7, 1.5);
    expect(queue.pop()).toEqual({ value: 7, priority: 1.5 });
  });

  it('settles a tie by the order things were pushed', () => {
    // Two routes of equal cost are both correct, so without this rule the
    // router returns a different one from one run to the next.
    const queue = new LinearQueue<string>();
    for (const value of ['first', 'second', 'third', 'fourth']) queue.push(value, 5);
    expect([queue.pop(), queue.pop(), queue.pop(), queue.pop()].map((e) => e?.value)).toEqual([
      'first',
      'second',
      'third',
      'fourth',
    ]);
  });

  it('keeps the tie rule when pushes and pops are interleaved', () => {
    const queue = new LinearQueue<string>();
    queue.push('a', 1);
    queue.push('b', 1);
    expect(queue.pop()?.value).toBe('a');
    queue.push('c', 1);
    expect(queue.pop()?.value).toBe('b');
    expect(queue.pop()?.value).toBe('c');
  });

  it('peeks without removing', () => {
    const queue = new LinearQueue<string>();
    queue.push('x', 3);
    queue.push('y', 2);
    expect(queue.peek()?.value).toBe('y');
    expect(queue.peek()?.value).toBe('y');
    expect(queue.size).toBe(2);
    expect(queue.pop()?.value).toBe('y');
    expect(queue.size).toBe(1);
  });

  it('agrees with a sorted array over interleaved pushes and pops', () => {
    const next = lcg(2401);
    const queue = new LinearQueue<number>();
    const shadow: Array<{ value: number; priority: number; order: number }> = [];
    let pushed = 0;
    for (let step = 0; step < 4000; step += 1) {
      if (shadow.length === 0 || next() < 0.6) {
        const priority = Math.round(next() * 40);
        queue.push(pushed, priority);
        shadow.push({ value: pushed, priority, order: pushed });
        pushed += 1;
      } else {
        shadow.sort((a, b) => a.priority - b.priority || a.order - b.order);
        const expected = shadow.shift();
        expect(queue.pop()?.value).toBe(expected?.value);
      }
    }
    expect(queue.size).toBe(shadow.length);
  });

  it('handles negative and fractional priorities', () => {
    const queue = new LinearQueue<string>();
    queue.push('zero', 0);
    queue.push('below', -2.5);
    queue.push('tiny', 1e-9);
    expect([queue.pop(), queue.pop(), queue.pop()].map((e) => e?.value)).toEqual([
      'below',
      'zero',
      'tiny',
    ]);
  });

  it('makes no comparison for a queue of one', () => {
    const queue = new LinearQueue<string>();
    queue.push('only', 1);
    queue.pop();
    expect(queue.comparisons).toBe(0);
  });

  it('counts one comparison per other item on every pop', () => {
    const queue = new LinearQueue<number>();
    for (let i = 0; i < 10; i += 1) queue.push(i, i);
    queue.pop();
    expect(queue.comparisons).toBe(9);
    queue.pop();
    expect(queue.comparisons).toBe(9 + 8);
  });

  it('forgets its count and its contents when cleared', () => {
    const queue = new LinearQueue<number>();
    for (let i = 0; i < 5; i += 1) queue.push(i, i);
    queue.pop();
    queue.clear();
    expect(queue.size).toBe(0);
    expect(queue.comparisons).toBe(0);
    queue.push(1, 1);
    queue.push(2, 2);
    expect(queue.pop()?.value).toBe(1);
  });

  it('refuses a priority that is not finite', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      try {
        new LinearQueue<string>().push('x', bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});
