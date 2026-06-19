import { require_ } from '../core/errors.js';
import { distanceToLine, distanceToSegment, segment } from './segment.js';
import { openRing, type Ring } from './polygon.js';
import { cross, subtract, type Vec2 } from './vector.js';

/**
 * Ramer-Douglas-Peucker.
 *
 * Keeps both endpoints, then keeps whichever intermediate point lies furthest
 * from the chord between the kept neighbours, recursing on each half until the
 * furthest point is within `tolerance` metres. The guarantee this buys is a
 * bound on the deviation: no input point ends up further than `tolerance` from
 * the output polyline.
 *
 * What it cannot do is hit a vertex budget, because the relationship between
 * the tolerance and the surviving count depends on the shape. For that,
 * {@link simplifyVisvalingam}.
 *
 * The recursion is run on an explicit stack. A polyline drawn from a real
 * source can be hundreds of thousands of points long, and the natural recursive
 * spelling reaches a depth proportional to that in the worst case.
 */
export function simplifyDouglasPeucker(points: readonly Vec2[], tolerance: number): Vec2[] {
  return douglasPeuckerIndices(points, tolerance).map((index) => points[index] as Vec2);
}

/**
 * The indices {@link simplifyDouglasPeucker} keeps, which is where the work
 * actually happens. Callers carrying a parallel array — timestamps along a
 * track, say — need the indices rather than the points, and deriving them
 * afterwards by matching coordinates goes wrong the moment a point repeats.
 */
export function douglasPeuckerIndices(points: readonly Vec2[], tolerance: number): number[] {
  require_(
    Number.isFinite(tolerance) && tolerance >= 0,
    'MALFORMED_INPUT',
    'tolerance must be a finite non-negative distance',
    { tolerance },
  );
  if (points.length <= 2) return points.map((_, index) => index);

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop() as [number, number];
    if (to <= from + 1) continue;
    const chord = segment(points[from] as Vec2, points[to] as Vec2);
    let worst = -1;
    let worstIndex = -1;
    for (let i = from + 1; i < to; i += 1) {
      const d = distanceToLine(chord, points[i] as Vec2);
      if (d > worst) {
        worst = d;
        worstIndex = i;
      }
    }
    if (worst > tolerance && worstIndex > 0) {
      keep[worstIndex] = 1;
      stack.push([from, worstIndex], [worstIndex, to]);
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i] === 1) indices.push(i);
  }
  return indices;
}

/** Twice the area of the triangle formed by a vertex and its two neighbours. */
function effectiveArea(a: Vec2, b: Vec2, c: Vec2): number {
  return Math.abs(cross(subtract(b, a), subtract(c, a))) / 2;
}

interface Node {
  index: number;
  prev: number;
  next: number;
  area: number;
  removed: boolean;
}

/**
 * Visvalingam-Whyatt.
 *
 * Repeatedly discards the vertex whose triangle with its immediate neighbours
 * is smallest, until `count` vertices remain. Endpoints are never candidates.
 *
 * Effective areas are held monotonic: when a vertex is discarded, its
 * neighbours' recomputed areas are raised to at least the discarded vertex's
 * area. Without that, a vertex can acquire a smaller area than one already
 * thrown away, and the sequence of simplifications stops being nested — a
 * coarser result would keep a point a finer one had dropped, which makes the
 * output useless as a level-of-detail ladder.
 */
export function simplifyVisvalingam(points: readonly Vec2[], count: number): Vec2[] {
  require_(
    Number.isInteger(count) && count >= 2,
    'MALFORMED_INPUT',
    'the vertex budget must be an integer of at least two',
    {
      count,
    },
  );
  if (points.length <= count) return [...points];
  if (points.length <= 2) return [...points];

  const nodes: Node[] = points.map((_, index) => ({
    index,
    prev: index - 1,
    next: index + 1,
    area: Infinity,
    removed: false,
  }));
  for (let i = 1; i < points.length - 1; i += 1) {
    (nodes[i] as Node).area = effectiveArea(
      points[i - 1] as Vec2,
      points[i] as Vec2,
      points[i + 1] as Vec2,
    );
  }

  let remaining = points.length;
  let floor = 0;
  while (remaining > count) {
    let victim = -1;
    let smallest = Infinity;
    for (let i = 1; i < points.length - 1; i += 1) {
      const node = nodes[i] as Node;
      if (node.removed) continue;
      if (node.area < smallest) {
        smallest = node.area;
        victim = i;
      }
    }
    if (victim < 0) break;
    const node = nodes[victim] as Node;
    floor = Math.max(floor, node.area);
    node.removed = true;
    remaining -= 1;
    const prev = nodes[node.prev] as Node;
    const next = nodes[node.next] as Node;
    prev.next = node.next;
    next.prev = node.prev;
    for (const neighbour of [prev, next]) {
      if (neighbour.prev < 0 || neighbour.next >= points.length) continue;
      const recomputed = effectiveArea(
        points[neighbour.prev] as Vec2,
        points[neighbour.index] as Vec2,
        points[neighbour.next] as Vec2,
      );
      neighbour.area = Math.max(recomputed, floor);
    }
  }

  const out: Vec2[] = [];
  for (const node of nodes) {
    if (!node.removed) out.push(points[node.index] as Vec2);
  }
  return out;
}

/**
 * The effective area of every vertex, in the order the points arrive.
 *
 * Endpoints report `Infinity` — they survive every simplification. Sorting by
 * this value and taking a prefix reproduces {@link simplifyVisvalingam} for any
 * budget, which is what makes it usable as a precomputed level-of-detail
 * ladder rather than a one-shot answer.
 */
export function visvalingamWeights(points: readonly Vec2[]): number[] {
  if (points.length <= 2) return points.map(() => Infinity);
  const weights = points.map(() => Infinity);
  const nodes: Node[] = points.map((_, index) => ({
    index,
    prev: index - 1,
    next: index + 1,
    area: Infinity,
    removed: false,
  }));
  for (let i = 1; i < points.length - 1; i += 1) {
    (nodes[i] as Node).area = effectiveArea(
      points[i - 1] as Vec2,
      points[i] as Vec2,
      points[i + 1] as Vec2,
    );
  }
  let floor = 0;
  for (let step = 0; step < points.length - 2; step += 1) {
    let victim = -1;
    let smallest = Infinity;
    for (let i = 1; i < points.length - 1; i += 1) {
      const node = nodes[i] as Node;
      if (node.removed) continue;
      if (node.area < smallest) {
        smallest = node.area;
        victim = i;
      }
    }
    if (victim < 0) break;
    const node = nodes[victim] as Node;
    floor = Math.max(floor, node.area);
    weights[victim] = floor;
    node.removed = true;
    const prev = nodes[node.prev] as Node;
    const next = nodes[node.next] as Node;
    prev.next = node.next;
    next.prev = node.prev;
    for (const neighbour of [prev, next]) {
      if (neighbour.prev < 0 || neighbour.next >= points.length) continue;
      neighbour.area = Math.max(
        effectiveArea(
          points[neighbour.prev] as Vec2,
          points[neighbour.index] as Vec2,
          points[neighbour.next] as Vec2,
        ),
        floor,
      );
    }
  }
  return weights;
}

/**
 * Simplify a ring's open point list.
 *
 * The closing edge is not considered, which is the price of reusing the
 * polyline algorithm; a ring simplified below three points is returned as it
 * stands rather than padded back out.
 */
export function simplifyRing(ring: Ring, tolerance: number): Ring {
  const open = openRing(ring);
  if (open.length <= 3) return open;
  const simplified = simplifyDouglasPeucker(open, tolerance);
  return simplified.length >= 3 ? simplified : open;
}

/**
 * The largest distance from any input point to the simplified polyline — the
 * directed Hausdorff distance from the original to the result.
 *
 * This measures against the drawn segments, not against the infinite lines
 * through them, so it is what a reader would see on screen rather than the
 * quantity the recursion happens to bound.
 */
export function simplificationError(
  original: readonly Vec2[],
  simplified: readonly Vec2[],
): number {
  if (simplified.length < 2 || original.length === 0) return 0;
  let worst = 0;
  for (const point of original) {
    let best = Infinity;
    for (let i = 1; i < simplified.length; i += 1) {
      const d = distanceToSegment(segment(simplified[i - 1] as Vec2, simplified[i] as Vec2), point);
      if (d < best) best = d;
    }
    if (best > worst) worst = best;
  }
  return worst;
}
