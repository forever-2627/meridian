import { require_ } from '../core/errors.js';

/** An item waiting in a queue, and what it is waiting behind. */
export interface QueueEntry<T> {
  readonly value: T;
  readonly priority: number;
}

/**
 * A queue that gives up its cheapest item first.
 *
 * Ties go to whichever was pushed first. That is not an implementation detail a
 * caller may ignore: two routes of equal cost are both correct answers, and a
 * router that picks between them by whichever the queue happened to hold first
 * returns a different route from one run to the next unless the rule is fixed.
 */
export interface PriorityQueue<T> {
  readonly size: number;
  /** How many priority comparisons this queue has made since it was built. */
  readonly comparisons: number;
  push(value: T, priority: number): void;
  pop(): QueueEntry<T> | null;
  peek(): QueueEntry<T> | null;
  clear(): void;
}

interface Slot<T> {
  readonly value: T;
  readonly priority: number;
  /** The order this was pushed in, which is how a tie is settled. */
  readonly sequence: number;
}

/**
 * A priority queue that finds its minimum by scanning.
 *
 * Every pop walks the whole queue, so a search that settles `n` nodes does work
 * proportional to `n` squared, which passes the budget in `routing.md` while the
 * queue is still small. The searches use {@link BinaryHeap} instead. This is
 * kept because it is short enough to be obviously correct, and because it is
 * what the heap is checked against: the two settle ties the same way, so
 * swapping one for the other cannot change which of several equally cheap walks
 * comes back.
 */
export class LinearQueue<T> implements PriorityQueue<T> {
  private readonly slots: Slot<T>[] = [];
  private pushed = 0;
  private counted = 0;

  get size(): number {
    return this.slots.length;
  }

  get comparisons(): number {
    return this.counted;
  }

  push(value: T, priority: number): void {
    require_(Number.isFinite(priority), 'MALFORMED_INPUT', 'a priority must be finite', {
      priority,
    });
    this.slots.push({ value, priority, sequence: this.pushed });
    this.pushed += 1;
  }

  private indexOfMinimum(): number {
    let best = 0;
    for (let i = 1; i < this.slots.length; i += 1) {
      const candidate = this.slots[i];
      const incumbent = this.slots[best];
      if (candidate === undefined || incumbent === undefined) continue;
      this.counted += 1;
      // The sequence, not the position. Removing the minimum moves the last
      // slot into the hole, so array order stops being push order after the
      // first pop and a tie settled by position drifts from there on.
      if (
        candidate.priority < incumbent.priority ||
        (candidate.priority === incumbent.priority && candidate.sequence < incumbent.sequence)
      ) {
        best = i;
      }
    }
    return best;
  }

  pop(): QueueEntry<T> | null {
    if (this.slots.length === 0) return null;
    const index = this.indexOfMinimum();
    const slot = this.slots[index];
    if (slot === undefined) return null;
    const last = this.slots.pop() as Slot<T>;
    if (index < this.slots.length) this.slots[index] = last;
    return { value: slot.value, priority: slot.priority };
  }

  peek(): QueueEntry<T> | null {
    if (this.slots.length === 0) return null;
    const slot = this.slots[this.indexOfMinimum()];
    return slot === undefined ? null : { value: slot.value, priority: slot.priority };
  }

  clear(): void {
    this.slots.length = 0;
    this.counted = 0;
    this.pushed = 0;
  }
}
