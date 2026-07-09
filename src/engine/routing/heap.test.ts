import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { BinaryHeap, comparisonBudget } from './heap.js';
import { LinearQueue, type PriorityQueue } from './queue.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** Everything a queue gives up, in the order it gives it up. */
function drain<T>(queue: PriorityQueue<T>): T[] {
  const out: T[] = [];
  for (;;) {
    const entry = queue.pop();
    if (entry === null) return out;
    out.push(entry.value);
  }
}

describe('BinaryHeap', () => {
  it('gives up its cheapest item first', () => {
    const heap = new BinaryHeap<string>();
    heap.push('c', 3);
    heap.push('a', 1);
    heap.push('b', 2);
    expect(drain(heap)).toEqual(['a', 'b', 'c']);
  });

  it('is empty before anything is pushed and after everything is popped', () => {
    const heap = new BinaryHeap<string>();
    expect(heap.size).toBe(0);
    expect(heap.pop()).toBeNull();
    expect(heap.peek()).toBeNull();
    heap.push('a', 1);
    expect(heap.size).toBe(1);
    heap.pop();
    expect(heap.size).toBe(0);
    expect(heap.pop()).toBeNull();
  });

  it('shows the top without taking it', () => {
    const heap = new BinaryHeap<string>();
    heap.push('b', 2);
    heap.push('a', 1);
    expect(heap.peek()).toEqual({ value: 'a', priority: 1 });
    expect(heap.size).toBe(2);
  });

  it('settles a tie by the order the two were pushed in', () => {
    const heap = new BinaryHeap<string>();
    heap.push('first', 5);
    heap.push('second', 5);
    heap.push('third', 5);
    expect(drain(heap)).toEqual(['first', 'second', 'third']);
  });

  it('settles a tie the same way the scanning queue does', () => {
    // Two queues that break ties differently return different routes of the
    // same cost, and a route that changes when the queue is swapped out looks
    // exactly like a route that changed because the graph did.
    const random = lcg(20260709);
    for (let round = 0; round < 40; round += 1) {
      const heap = new BinaryHeap<number>();
      const linear = new LinearQueue<number>();
      for (let i = 0; i < 60; i += 1) {
        // Few enough distinct priorities that ties are the rule, not the case.
        const priority = Math.floor(random() * 6);
        heap.push(i, priority);
        linear.push(i, priority);
      }
      expect(drain(heap)).toEqual(drain(linear));
    }
  });

  it('keeps the heap ordered through any sequence of pushes and pops', () => {
    const random = lcg(7);
    const heap = new BinaryHeap<number>();
    for (let step = 0; step < 500; step += 1) {
      if (random() < 0.6 || heap.size === 0) heap.push(step, Math.floor(random() * 1000));
      else heap.pop();
      expect(heap.isOrdered()).toBe(true);
    }
  });

  it('hands back a sorted run whatever order it was given', () => {
    const random = lcg(99);
    const priorities = Array.from({ length: 400 }, () => Math.floor(random() * 10000));
    const heap = new BinaryHeap<number>();
    priorities.forEach((priority, index) => heap.push(index, priority));
    const order = drain(heap).map((index) => priorities[index] as number);
    expect(order).toEqual([...priorities].sort((a, b) => a - b));
  });

  it('refuses a priority that is not a number', () => {
    const heap = new BinaryHeap<string>();
    try {
      heap.push('a', Number.NaN);
      throw new Error('expected a failure');
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('forgets everything when it is cleared', () => {
    const heap = new BinaryHeap<string>({ key: (value) => value });
    heap.push('a', 1);
    heap.clear();
    expect(heap.size).toBe(0);
    expect(heap.comparisons).toBe(0);
    expect(heap.holds('a')).toBe(false);
  });
});

describe('BinaryHeap keyed by identity', () => {
  it('holds one entry per key', () => {
    const heap = new BinaryHeap<string>({ key: (value) => value });
    heap.push('a', 5);
    heap.push('a', 3);
    expect(heap.size).toBe(1);
    expect(heap.priorityOf('a')).toBe(3);
  });

  it('ignores a push that would make an entry dearer', () => {
    // A queue that let a waiting value get dearer would contradict an order it
    // has already handed out to whoever peeked.
    const heap = new BinaryHeap<string>({ key: (value) => value });
    heap.push('a', 3);
    heap.push('a', 9);
    expect(heap.priorityOf('a')).toBe(3);
  });

  it('moves a cheapened entry to the front', () => {
    const heap = new BinaryHeap<string>({ key: (value) => value });
    heap.push('a', 10);
    heap.push('b', 2);
    heap.push('c', 4);
    heap.push('a', 1);
    expect(drain(heap)).toEqual(['a', 'b', 'c']);
  });

  it('forgets a key once it has been popped', () => {
    const heap = new BinaryHeap<string>({ key: (value) => value });
    heap.push('a', 1);
    expect(heap.holds('a')).toBe(true);
    heap.pop();
    expect(heap.holds('a')).toBe(false);
    heap.push('a', 7);
    expect(heap.size).toBe(1);
  });

  it('never grows past the number of distinct keys', () => {
    const random = lcg(31337);
    const heap = new BinaryHeap<number>({ key: (value) => `${value % 25}` });
    for (let i = 0; i < 4000; i += 1) heap.push(i, random() * 100);
    expect(heap.size).toBeLessThanOrEqual(25);
  });

  it('gives up its keys cheapest first after any amount of cheapening', () => {
    const random = lcg(5150);
    const heap = new BinaryHeap<number>({ key: (value) => `${value % 40}` });
    const best = new Map<number, number>();
    for (let i = 0; i < 2000; i += 1) {
      const key = i % 40;
      const priority = random() * 100;
      const held = best.get(key);
      if (held === undefined || priority < held) best.set(key, priority);
      heap.push(key, priority);
    }
    const out: number[] = [];
    for (;;) {
      const entry = heap.pop();
      if (entry === null) break;
      out.push(entry.priority);
      expect(entry.priority).toBe(best.get(entry.value));
    }
    expect(out).toEqual([...out].sort((a, b) => a - b));
    expect(out).toHaveLength(40);
  });
});

describe('the comparison budget', () => {
  it('is the number routing.md states', () => {
    expect(comparisonBudget(1)).toBeCloseTo(4 * Math.log2(2), 12);
    expect(comparisonBudget(1024)).toBeCloseTo(4 * 1024 * Math.log2(1025), 12);
  });

  it('holds for a heap filled and emptied', () => {
    const random = lcg(2468);
    const size = 4096;
    const heap = new BinaryHeap<number>();
    for (let i = 0; i < size; i += 1) heap.push(i, random() * 1e6);
    drain(heap);
    expect(heap.comparisons).toBeLessThan(comparisonBudget(size));
  });

  it('does not hold for the queue that scans', () => {
    // The reason the heap exists. A scan compares against every waiting item,
    // so its count grows with the square of the size: at four thousand entries
    // it is already more than forty times the budget, and the gap widens with
    // every entry after that.
    const random = lcg(2468);
    const size = 4096;
    const linear = new LinearQueue<number>();
    for (let i = 0; i < size; i += 1) linear.push(i, random() * 1e6);
    drain(linear);
    expect(linear.comparisons).toBeGreaterThan(comparisonBudget(size) * 40);
  });
});
