import { require_ } from '../core/errors.js';
import { boxContainsBox, boxesIntersect, planeBox, type PlaneBox } from '../geometry/polygon.js';
import type { Vec2 } from '../geometry/vector.js';
import { distanceToBox } from './quadtree.js';

/** Boxes a leaf holds, and children an internal node holds. */
export const DEFAULT_NODE_SIZE = 9;

interface Node {
  readonly box: PlaneBox;
  /** Indices into the original array, on a leaf; empty on an internal node. */
  readonly items: readonly number[];
  readonly children: readonly Node[];
}

/** A box together with how far it is from whatever was asked about. */
export interface RankedBox {
  readonly index: number;
  readonly box: PlaneBox;
  readonly distance: number;
}

function unionOf(boxes: readonly PlaneBox[]): PlaneBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    if (box.minX < minX) minX = box.minX;
    if (box.minY < minY) minY = box.minY;
    if (box.maxX > maxX) maxX = box.maxX;
    if (box.maxY > maxY) maxY = box.maxY;
  }
  return planeBox(minX, minY, maxX, maxY);
}

function centreX(box: PlaneBox): number {
  return (box.minX + box.maxX) / 2;
}

function centreY(box: PlaneBox): number {
  return (box.minY + box.maxY) / 2;
}

/**
 * A static R-tree over boxes, packed by sort-tile-recursive.
 *
 * Both sorts matter. The first cuts the data into vertical slices; the second
 * cuts each slice into leaves. Packing on one axis alone gives leaves as tall
 * as the whole dataset, and a query box overlapping one slice then overlaps
 * every leaf in it — the tree is built and the query is still linear.
 *
 * There is no insert. An R-tree insertion needs a split heuristic, the good
 * ones are a subject of their own, and a map's index is rebuilt wholesale far
 * more often than it is amended.
 */
export class PackedRTree {
  readonly nodeSize: number;
  private readonly boxes: readonly PlaneBox[];
  private readonly root: Node | null;

  constructor(boxes: readonly PlaneBox[], nodeSize: number = DEFAULT_NODE_SIZE) {
    require_(
      Number.isInteger(nodeSize) && nodeSize >= 2,
      'MALFORMED_INPUT',
      'node size must be a whole number of at least two',
      { nodeSize },
    );
    this.nodeSize = nodeSize;
    this.boxes = boxes;
    this.root = boxes.length === 0 ? null : this.pack(boxes.map((_, index) => index));
  }

  get size(): number {
    return this.boxes.length;
  }

  /** The extent of everything the tree holds, or null when it holds nothing. */
  get bounds(): PlaneBox | null {
    return this.root === null ? null : this.root.box;
  }

  private leafOf(items: readonly number[]): Node {
    return {
      box: unionOf(items.map((index) => this.boxes[index] as PlaneBox)),
      items,
      children: [],
    };
  }

  private pack(indices: number[]): Node {
    if (indices.length <= this.nodeSize) return this.leafOf(indices);

    // Slice count is the square root of the leaf count, so slices and the runs
    // within them come out about equally wide: that is what makes leaves
    // square-ish rather than long and thin.
    const leafCount = Math.ceil(indices.length / this.nodeSize);
    const sliceCount = Math.ceil(Math.sqrt(leafCount));
    const perSlice = Math.ceil(indices.length / sliceCount);

    const byX = [...indices].sort(
      (a, b) => centreX(this.boxes[a] as PlaneBox) - centreX(this.boxes[b] as PlaneBox) || a - b,
    );

    const leaves: Node[] = [];
    for (let start = 0; start < byX.length; start += perSlice) {
      const slice = byX.slice(start, start + perSlice);
      slice.sort(
        (a, b) => centreY(this.boxes[a] as PlaneBox) - centreY(this.boxes[b] as PlaneBox) || a - b,
      );
      for (let cut = 0; cut < slice.length; cut += this.nodeSize) {
        leaves.push(this.leafOf(slice.slice(cut, cut + this.nodeSize)));
      }
    }
    return this.packLevels(leaves);
  }

  /** Pack a level of nodes into the level above, until one node remains. */
  private packLevels(level: Node[]): Node {
    let current = level;
    while (current.length > 1) {
      const leafCount = Math.ceil(current.length / this.nodeSize);
      const sliceCount = Math.ceil(Math.sqrt(leafCount));
      const perSlice = Math.ceil(current.length / sliceCount);

      const byX = [...current].sort((a, b) => centreX(a.box) - centreX(b.box));
      const next: Node[] = [];
      for (let start = 0; start < byX.length; start += perSlice) {
        const slice = byX.slice(start, start + perSlice);
        slice.sort((a, b) => centreY(a.box) - centreY(b.box));
        for (let cut = 0; cut < slice.length; cut += this.nodeSize) {
          const group = slice.slice(cut, cut + this.nodeSize);
          next.push({ box: unionOf(group.map((node) => node.box)), items: [], children: group });
        }
      }
      current = next;
    }
    return current[0] as Node;
  }

  /** The indices of every box overlapping the query, in no particular order. */
  search(query: PlaneBox): number[] {
    if (this.root === null) return [];
    const found: number[] = [];
    const stack: Node[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop() as Node;
      if (!boxesIntersect(node.box, query)) continue;
      if (node.children.length === 0) {
        for (const index of node.items) {
          if (boxesIntersect(this.boxes[index] as PlaneBox, query)) found.push(index);
        }
      } else {
        for (const child of node.children) stack.push(child);
      }
    }
    return found;
  }

  /**
   * The indices of every box lying entirely inside the query.
   *
   * A whole subtree whose own box is inside the query can be taken without
   * testing anything in it, which is what makes this cheaper than filtering
   * {@link search}'s output rather than merely different.
   */
  searchContained(query: PlaneBox): number[] {
    if (this.root === null) return [];
    const found: number[] = [];
    const stack: Array<{ node: Node; whole: boolean }> = [
      { node: this.root, whole: boxContainsBox(query, this.root.box) },
    ];
    while (stack.length > 0) {
      const { node, whole } = stack.pop() as { node: Node; whole: boolean };
      if (!whole && !boxesIntersect(node.box, query)) continue;
      if (node.children.length === 0) {
        for (const index of node.items) {
          if (whole || boxContainsBox(query, this.boxes[index] as PlaneBox)) found.push(index);
        }
      } else {
        for (const child of node.children) {
          stack.push({ node: child, whole: whole || boxContainsBox(query, child.box) });
        }
      }
    }
    return found;
  }

  /**
   * The `count` boxes nearest a point, nearest first.
   *
   * Same best-first walk as the quadtree's, over box distances: the distance to
   * a box is to its nearest point, which is zero for a point inside it, so any
   * number of boxes can tie at zero and the order among them is not defined.
   */
  nearest(point: Vec2, count = 1): RankedBox[] {
    require_(
      Number.isInteger(count) && count >= 1,
      'MALFORMED_INPUT',
      'count must be a whole number of at least one',
      { count },
    );
    if (this.root === null) return [];
    const queue: Array<{ node: Node; distance: number }> = [
      { node: this.root, distance: distanceToBox(this.root.box, point) },
    ];
    const best: RankedBox[] = [];
    let worst = Infinity;

    while (queue.length > 0) {
      let pick = 0;
      for (let i = 1; i < queue.length; i += 1) {
        const candidate = queue[i] as { distance: number };
        if (candidate.distance < (queue[pick] as { distance: number }).distance) pick = i;
      }
      const entry = queue.splice(pick, 1)[0] as { node: Node; distance: number };
      if (best.length >= count && entry.distance > worst) break;

      if (entry.node.children.length === 0) {
        for (const index of entry.node.items) {
          const box = this.boxes[index] as PlaneBox;
          const separation = distanceToBox(box, point);
          if (best.length < count || separation < worst) {
            if (best.length >= count) best.pop();
            best.push({ index, box, distance: separation });
            best.sort((a, b) => a.distance - b.distance);
            worst = (best[best.length - 1] as RankedBox).distance;
          }
        }
      } else {
        for (const child of entry.node.children) {
          queue.push({ node: child, distance: distanceToBox(child.box, point) });
        }
      }
    }
    return best;
  }

  /** How many levels the tree has. A tree of one leaf has one. */
  height(): number {
    if (this.root === null) return 0;
    let levels = 1;
    let node = this.root;
    while (node.children.length > 0) {
      levels += 1;
      node = node.children[0] as Node;
    }
    return levels;
  }

  /** How many leaves the tree has, which is what a query's cost is measured in. */
  leafCount(): number {
    if (this.root === null) return 0;
    let leaves = 0;
    const stack: Node[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop() as Node;
      if (node.children.length === 0) leaves += 1;
      else for (const child of node.children) stack.push(child);
    }
    return leaves;
  }
}

/** Build a tree over the bounding boxes of a set of point groups. */
export function packBoxes(
  boxes: readonly PlaneBox[],
  nodeSize: number = DEFAULT_NODE_SIZE,
): PackedRTree {
  return new PackedRTree(boxes, nodeSize);
}
