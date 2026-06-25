import { require_ } from '../core/errors.js';
import { boxContainsPoint, boxesIntersect, planeBox, type PlaneBox } from '../geometry/polygon.js';
import { distance, type Vec2 } from '../geometry/vector.js';

/** One thing held at one place. */
export interface Entry<T> {
  readonly point: Vec2;
  readonly value: T;
}

/** An entry together with how far it is from whatever was asked about. */
export interface Ranked<T> extends Entry<T> {
  readonly distance: number;
}

export interface QuadtreeOptions {
  /** Entries a node holds before it splits. Default 8. */
  readonly capacity?: number;
  /** Levels below the root a node may sit at. Default 24. */
  readonly maxDepth?: number;
}

const DEFAULT_CAPACITY = 8;

/**
 * Twenty-four levels of splitting divides a continent-sized extent down to
 * a couple of millimetres, and stops a run of exactly equal points — which no
 * number of splits can separate — from recursing until the stack gives out.
 */
const DEFAULT_MAX_DEPTH = 24;

interface Node<T> {
  box: PlaneBox;
  depth: number;
  entries: Entry<T>[];
  children: [Node<T>, Node<T>, Node<T>, Node<T>] | null;
}

function makeNode<T>(box: PlaneBox, depth: number): Node<T> {
  return { box, depth, entries: [], children: null };
}

function quadrants(box: PlaneBox): [PlaneBox, PlaneBox, PlaneBox, PlaneBox] {
  const midX = (box.minX + box.maxX) / 2;
  const midY = (box.minY + box.maxY) / 2;
  return [
    planeBox(box.minX, midY, midX, box.maxY),
    planeBox(midX, midY, box.maxX, box.maxY),
    planeBox(box.minX, box.minY, midX, midY),
    planeBox(midX, box.minY, box.maxX, midY),
  ];
}

/**
 * Which child a point belongs to.
 *
 * Quadrant boxes share their edges, so a point on a shared edge is inside two
 * of them. Comparing against the midpoints directly settles it the same way
 * every time, which the box test would not.
 */
function quadrantOf(box: PlaneBox, point: Vec2): number {
  const midX = (box.minX + box.maxX) / 2;
  const midY = (box.minY + box.maxY) / 2;
  const east = point.x >= midX ? 1 : 0;
  const north = point.y >= midY ? 0 : 2;
  return east + north;
}

/** The shortest distance from a point to any part of a box. Zero inside it. */
export function distanceToBox(box: PlaneBox, point: Vec2): number {
  const dx = Math.max(box.minX - point.x, 0, point.x - box.maxX);
  const dy = Math.max(box.minY - point.y, 0, point.y - box.maxY);
  return Math.hypot(dx, dy);
}

/**
 * A point quadtree over a fixed extent.
 *
 * The extent is fixed at construction because growing one means rebuilding the
 * whole tree, and a caller who knows the extent — which on a map is always,
 * since the projection has one — should not pay for the case that does not
 * arise. A point outside the extent is refused rather than silently clamped.
 */
export class Quadtree<T> {
  readonly bounds: PlaneBox;
  readonly capacity: number;
  readonly maxDepth: number;
  private root: Node<T>;
  private count = 0;

  constructor(bounds: PlaneBox, options: QuadtreeOptions = {}) {
    const capacity = options.capacity ?? DEFAULT_CAPACITY;
    const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
    require_(
      Number.isInteger(capacity) && capacity >= 1,
      'MALFORMED_INPUT',
      'capacity must be a whole number of at least one',
      { capacity },
    );
    require_(
      Number.isInteger(maxDepth) && maxDepth >= 0 && maxDepth <= 32,
      'MALFORMED_INPUT',
      'maximum depth must be a whole number between 0 and 32',
      { maxDepth },
    );
    this.bounds = bounds;
    this.capacity = capacity;
    this.maxDepth = maxDepth;
    this.root = makeNode<T>(bounds, 0);
  }

  /** How many entries the tree holds. */
  get size(): number {
    return this.count;
  }

  /** Add an entry. A point already present gains a second entry rather than replacing the first. */
  insert(point: Vec2, value: T): void {
    require_(
      boxContainsPoint(this.bounds, point),
      'INVALID_BOUNDS',
      'the point lies outside the extent this tree was built for',
      { x: point.x, y: point.y },
    );
    let node = this.root;
    for (;;) {
      if (node.children !== null) {
        node = node.children[quadrantOf(node.box, point) as 0 | 1 | 2 | 3];
        continue;
      }
      if (node.entries.length < this.capacity || node.depth >= this.maxDepth) {
        node.entries.push({ point, value });
        this.count += 1;
        return;
      }
      this.split(node);
    }
  }

  private split(node: Node<T>): void {
    const boxes = quadrants(node.box);
    node.children = [
      makeNode<T>(boxes[0], node.depth + 1),
      makeNode<T>(boxes[1], node.depth + 1),
      makeNode<T>(boxes[2], node.depth + 1),
      makeNode<T>(boxes[3], node.depth + 1),
    ];
    const held = node.entries;
    node.entries = [];
    for (const entry of held) {
      node.children[quadrantOf(node.box, entry.point) as 0 | 1 | 2 | 3].entries.push(entry);
    }
  }

  /**
   * Remove one entry matching both the point and the value, and report whether
   * there was one.
   *
   * Nodes are not merged when they empty. Merging turns a removal into a walk
   * back up the tree, and a point that repeatedly crosses a boundary would then
   * split and merge the same node forever; an empty node costs four references.
   */
  remove(point: Vec2, value: T): boolean {
    if (!boxContainsPoint(this.bounds, point)) return false;
    let node = this.root;
    while (node.children !== null) {
      node = node.children[quadrantOf(node.box, point) as 0 | 1 | 2 | 3];
    }
    for (let i = 0; i < node.entries.length; i += 1) {
      const entry = node.entries[i] as Entry<T>;
      if (entry.value === value && entry.point.x === point.x && entry.point.y === point.y) {
        node.entries.splice(i, 1);
        this.count -= 1;
        return true;
      }
    }
    return false;
  }

  /** Every entry whose point falls inside the box, boundary included. */
  query(box: PlaneBox): Entry<T>[] {
    const found: Entry<T>[] = [];
    const stack: Node<T>[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop() as Node<T>;
      if (!boxesIntersect(node.box, box)) continue;
      if (node.children === null) {
        for (const entry of node.entries) {
          if (boxContainsPoint(box, entry.point)) found.push(entry);
        }
      } else {
        stack.push(node.children[0], node.children[1], node.children[2], node.children[3]);
      }
    }
    return found;
  }

  /**
   * Everything within `radius` of a point, nearest first.
   *
   * The box query runs first and the exact distance test only on what it
   * returns. That ordering is the whole point: the box test is what keeps the
   * square root off all but a handful of the collection.
   */
  within(point: Vec2, radius: number): Ranked<T>[] {
    require_(
      Number.isFinite(radius) && radius >= 0,
      'MALFORMED_INPUT',
      'radius must be a finite non-negative distance',
      { radius },
    );
    const window = planeBox(point.x - radius, point.y - radius, point.x + radius, point.y + radius);
    const found: Ranked<T>[] = [];
    for (const entry of this.query(window)) {
      const separation = distance(entry.point, point);
      if (separation <= radius) {
        found.push({ point: entry.point, value: entry.value, distance: separation });
      }
    }
    found.sort((a, b) => a.distance - b.distance);
    return found;
  }

  /**
   * The `count` entries closest to a point, nearest first.
   *
   * A best-first walk: nodes wait in a queue ordered by the distance from the
   * query to the node's own box, and a node is opened only while that distance
   * is smaller than the worst candidate held so far. The walk therefore touches
   * a neighbourhood rather than the tree.
   */
  nearest(point: Vec2, count = 1): Ranked<T>[] {
    require_(
      Number.isInteger(count) && count >= 1,
      'MALFORMED_INPUT',
      'count must be a whole number of at least one',
      { count },
    );
    const queue: Array<{ node: Node<T>; distance: number }> = [
      { node: this.root, distance: distanceToBox(this.root.box, point) },
    ];
    const best: Ranked<T>[] = [];
    let worst = Infinity;

    while (queue.length > 0) {
      let pick = 0;
      for (let i = 1; i < queue.length; i += 1) {
        if (
          (queue[i] as { distance: number }).distance <
          (queue[pick] as { distance: number }).distance
        ) {
          pick = i;
        }
      }
      const { node, distance: nodeDistance } = queue.splice(pick, 1)[0] as {
        node: Node<T>;
        distance: number;
      };
      if (best.length >= count && nodeDistance > worst) break;

      if (node.children === null) {
        for (const entry of node.entries) {
          const separation = distance(entry.point, point);
          if (best.length < count) {
            best.push({ point: entry.point, value: entry.value, distance: separation });
            best.sort((a, b) => a.distance - b.distance);
            worst = (best[best.length - 1] as Ranked<T>).distance;
          } else if (separation < worst) {
            best[best.length - 1] = {
              point: entry.point,
              value: entry.value,
              distance: separation,
            };
            best.sort((a, b) => a.distance - b.distance);
            worst = (best[best.length - 1] as Ranked<T>).distance;
          }
        }
      } else {
        for (const child of node.children) {
          queue.push({ node: child, distance: distanceToBox(child.box, point) });
        }
      }
    }
    return best;
  }

  /** Every entry, in no particular order. */
  all(): Entry<T>[] {
    return this.query(this.bounds);
  }

  /** Discard everything, keeping the extent and the settings. */
  clear(): void {
    this.root = makeNode<T>(this.bounds, 0);
    this.count = 0;
  }

  /** How deep the tree actually goes. A tree holding nothing has depth zero. */
  depth(): number {
    let deepest = 0;
    const stack: Node<T>[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop() as Node<T>;
      if (node.children === null) {
        if (node.entries.length > 0) deepest = Math.max(deepest, node.depth);
      } else {
        stack.push(node.children[0], node.children[1], node.children[2], node.children[3]);
      }
    }
    return deepest;
  }

  /**
   * The largest number of entries any one node holds.
   *
   * Above the capacity means the depth cap was reached, which in turn means a
   * run of points too close together for any number of splits to separate.
   */
  maxOccupancy(): number {
    let worst = 0;
    const stack: Node<T>[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop() as Node<T>;
      if (node.children === null) {
        worst = Math.max(worst, node.entries.length);
      } else {
        stack.push(node.children[0], node.children[1], node.children[2], node.children[3]);
      }
    }
    return worst;
  }
}

/** Build a quadtree over the smallest extent holding every entry, padded slightly. */
export function quadtreeOf<T>(
  entries: readonly Entry<T>[],
  options: QuadtreeOptions = {},
): Quadtree<T> {
  require_(entries.length > 0, 'EMPTY_GEOMETRY', 'a tree needs at least one entry to size itself');
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const entry of entries) {
    if (entry.point.x < minX) minX = entry.point.x;
    if (entry.point.y < minY) minY = entry.point.y;
    if (entry.point.x > maxX) maxX = entry.point.x;
    if (entry.point.y > maxY) maxY = entry.point.y;
  }
  // A collection all at one place would otherwise get an extent of zero width,
  // whose quadrant midpoints are its own edges.
  const pad = Math.max(1, (maxX - minX + maxY - minY) * 1e-6);
  const tree = new Quadtree<T>(planeBox(minX - pad, minY - pad, maxX + pad, maxY + pad), options);
  for (const entry of entries) tree.insert(entry.point, entry.value);
  return tree;
}
