import { require_ } from '../core/errors.js';
import type { PriorityQueue, QueueEntry } from './queue.js';

interface Slot<T> {
  value: T;
  priority: number;
  /** The order this was pushed in, which is how a tie is settled. */
  sequence: number;
}

/** How a heap recognises two pushes as being about the same thing. */
export interface HeapOptions<T> {
  /**
   * The identity of a value, when a queue should hold one entry per thing
   * rather than one per push.
   *
   * A search that pushes a node again every time it finds a cheaper way there
   * leaves the dearer entries behind to be skipped on the way out. That is
   * correct and it makes the queue as long as the number of edges relaxed
   * rather than the number of nodes, which is the difference between a
   * comparison count that stays inside the budget and one that does not.
   */
  readonly key?: (value: T) => string;
}

/**
 * A priority queue that keeps its cheapest item at the top of a binary heap.
 *
 * The heap is the array itself: the children of the slot at `i` are at `2i+1`
 * and `2i+2`, so nothing is stored to say where anything is. A push walks one
 * item up towards the root and a pop walks one down from it, and both stop as
 * soon as the order holds, which is why the work per operation is the depth of
 * the tree rather than its size.
 *
 * Ties are settled the same way {@link LinearQueue} settles them, by the order
 * the two were pushed in. Two queues that settle ties differently return
 * different routes of the same cost, and a route that changes when the queue is
 * swapped out is indistinguishable from one that changed because the graph did.
 */
export class BinaryHeap<T> implements PriorityQueue<T> {
  private readonly slots: Slot<T>[] = [];
  /** Where each key currently sits, when the heap holds one entry per key. */
  private readonly positions = new Map<string, number>();
  private readonly keyOf: ((value: T) => string) | null;
  private pushed = 0;
  private counted = 0;

  constructor(options: HeapOptions<T> = {}) {
    this.keyOf = options.key ?? null;
  }

  get size(): number {
    return this.slots.length;
  }

  get comparisons(): number {
    return this.counted;
  }

  /**
   * Whether the slot at `a` should come out before the slot at `b`.
   *
   * Every comparison the heap makes goes through here, so the count reported to
   * a caller is the count, not an estimate of one.
   */
  private before(a: number, b: number): boolean {
    const left = this.slots[a] as Slot<T>;
    const right = this.slots[b] as Slot<T>;
    this.counted += 1;
    if (left.priority !== right.priority) return left.priority < right.priority;
    return left.sequence < right.sequence;
  }

  private swap(a: number, b: number): void {
    const left = this.slots[a] as Slot<T>;
    const right = this.slots[b] as Slot<T>;
    this.slots[a] = right;
    this.slots[b] = left;
    if (this.keyOf !== null) {
      this.positions.set(this.keyOf(right.value), a);
      this.positions.set(this.keyOf(left.value), b);
    }
  }

  private siftUp(start: number): void {
    let index = start;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.before(index, parent)) break;
      this.swap(index, parent);
      index = parent;
    }
  }

  private siftDown(start: number): void {
    let index = start;
    for (;;) {
      const left = index * 2 + 1;
      if (left >= this.slots.length) break;
      const right = left + 1;
      // One comparison to pick the smaller child and one to test it against the
      // parent. A node with a single child costs only the second.
      const child = right < this.slots.length && this.before(right, left) ? right : left;
      if (!this.before(child, index)) break;
      this.swap(index, child);
      index = child;
    }
  }

  /**
   * Add a value, or lower the priority of one already held.
   *
   * With no key function every push is a new entry. With one, a push naming a
   * key already in the heap moves that entry instead: down to the new priority
   * if it is cheaper, and nowhere at all if it is not, since a queue that let a
   * value get dearer would break the order it has already handed out.
   */
  push(value: T, priority: number): void {
    require_(Number.isFinite(priority), 'MALFORMED_INPUT', 'a priority must be finite', {
      priority,
    });
    if (this.keyOf !== null) {
      const key = this.keyOf(value);
      const at = this.positions.get(key);
      if (at !== undefined) {
        const slot = this.slots[at] as Slot<T>;
        this.counted += 1;
        if (priority >= slot.priority) return;
        slot.value = value;
        slot.priority = priority;
        this.siftUp(at);
        return;
      }
      this.positions.set(key, this.slots.length);
    }
    this.slots.push({ value, priority, sequence: this.pushed });
    this.pushed += 1;
    this.siftUp(this.slots.length - 1);
  }

  pop(): QueueEntry<T> | null {
    const top = this.slots[0];
    if (top === undefined) return null;
    if (this.keyOf !== null) this.positions.delete(this.keyOf(top.value));
    const last = this.slots.pop() as Slot<T>;
    if (this.slots.length > 0) {
      this.slots[0] = last;
      if (this.keyOf !== null) this.positions.set(this.keyOf(last.value), 0);
      this.siftDown(0);
    }
    return { value: top.value, priority: top.priority };
  }

  peek(): QueueEntry<T> | null {
    const top = this.slots[0];
    return top === undefined ? null : { value: top.value, priority: top.priority };
  }

  /** Whether the heap already holds an entry for a key. Always false unkeyed. */
  holds(key: string): boolean {
    return this.positions.has(key);
  }

  /** The priority an entry is waiting at, or null when it is not waiting. */
  priorityOf(key: string): number | null {
    const at = this.positions.get(key);
    if (at === undefined) return null;
    return (this.slots[at] as Slot<T>).priority;
  }

  clear(): void {
    this.slots.length = 0;
    this.positions.clear();
    this.counted = 0;
    this.pushed = 0;
  }

  /**
   * Whether every slot is cheaper than both of its children.
   *
   * The invariant the whole structure rests on, exposed because it can be
   * checked in a test without reaching inside. Reading it costs comparisons
   * like any other, so it is not something to call from a search.
   */
  isOrdered(): boolean {
    for (let index = 1; index < this.slots.length; index += 1) {
      if (this.before(index, (index - 1) >> 1)) return false;
    }
    return true;
  }
}

/**
 * The comparisons a heap of `n` entries is allowed, from `routing.md`.
 *
 * Stated as a function rather than repeated at each call site, so the budget
 * asserted in a test is the budget the documentation gives.
 */
export function comparisonBudget(settled: number): number {
  return 4 * settled * Math.log2(settled + 1);
}
