import { boxContainsPoint, openRing, type PlaneBox, type Ring } from './polygon.js';
import { segment, type Segment } from './segment.js';
import { vec2, type Vec2 } from './vector.js';

/** The four sides a point can be beyond, one bit each. */
export const OUTCODE_INSIDE = 0;
export const OUTCODE_LEFT = 1;
export const OUTCODE_RIGHT = 2;
export const OUTCODE_BELOW = 4;
export const OUTCODE_ABOVE = 8;

/**
 * Which sides of the box a point lies beyond.
 *
 * Zero means inside, including exactly on the boundary. Two codes sharing a bit
 * means both endpoints are beyond the same side, which is enough to reject a
 * whole segment without computing anything.
 */
export function outcode(box: PlaneBox, point: Vec2): number {
  let code = OUTCODE_INSIDE;
  if (point.x < box.minX) code |= OUTCODE_LEFT;
  else if (point.x > box.maxX) code |= OUTCODE_RIGHT;
  if (point.y < box.minY) code |= OUTCODE_BELOW;
  else if (point.y > box.maxY) code |= OUTCODE_ABOVE;
  return code;
}

/**
 * Cohen-Sutherland.
 *
 * Trivially accepts when both endpoints are inside, trivially rejects when they
 * share an outside bit, and otherwise pushes one endpoint onto the boundary it
 * is beyond and repeats. Returns `null` when nothing survives.
 *
 * The loop is bounded. Each pass either terminates or clears at least one bit
 * of one endpoint's outcode, so four passes suffice; the counter is there so
 * that a coordinate at the edge of what a double can represent cannot spin
 * forever if the arithmetic stops making progress.
 */
export function clipSegmentToBox(s: Segment, box: PlaneBox): Segment | null {
  let ax = s.a.x;
  let ay = s.a.y;
  let bx = s.b.x;
  let by = s.b.y;
  let codeA = outcode(box, s.a);
  let codeB = outcode(box, s.b);

  for (let guard = 0; guard < 8; guard += 1) {
    if ((codeA | codeB) === 0) return segment(vec2(ax, ay), vec2(bx, by));
    if ((codeA & codeB) !== 0) return null;

    const code = codeA !== 0 ? codeA : codeB;
    let x = 0;
    let y = 0;
    if ((code & OUTCODE_ABOVE) !== 0) {
      x = ax + ((bx - ax) * (box.maxY - ay)) / (by - ay);
      y = box.maxY;
    } else if ((code & OUTCODE_BELOW) !== 0) {
      x = ax + ((bx - ax) * (box.minY - ay)) / (by - ay);
      y = box.minY;
    } else if ((code & OUTCODE_RIGHT) !== 0) {
      y = ay + ((by - ay) * (box.maxX - ax)) / (bx - ax);
      x = box.maxX;
    } else {
      y = ay + ((by - ay) * (box.minX - ax)) / (bx - ax);
      x = box.minX;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

    if (code === codeA) {
      ax = x;
      ay = y;
      codeA = outcode(box, vec2(ax, ay));
    } else {
      bx = x;
      by = y;
      codeB = outcode(box, vec2(bx, by));
    }
  }
  return null;
}

/** Whether any part of a segment falls inside the box. */
export function segmentIntersectsBox(s: Segment, box: PlaneBox): boolean {
  return clipSegmentToBox(s, box) !== null;
}

/** Clip a polyline to a box, returning each surviving run as its own polyline. */
export function clipPolylineToBox(points: readonly Vec2[], box: PlaneBox): Vec2[][] {
  const runs: Vec2[][] = [];
  let current: Vec2[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const clipped = clipSegmentToBox(segment(points[i - 1] as Vec2, points[i] as Vec2), box);
    if (clipped === null) {
      if (current.length >= 2) runs.push(current);
      current = [];
      continue;
    }
    if (current.length === 0) {
      current.push(clipped.a, clipped.b);
    } else {
      const last = current[current.length - 1] as Vec2;
      if (last.x !== clipped.a.x || last.y !== clipped.a.y) {
        // The line left the box and came back somewhere else: a new run.
        if (current.length >= 2) runs.push(current);
        current = [clipped.a, clipped.b];
      } else {
        current.push(clipped.b);
      }
    }
  }
  if (current.length >= 2) runs.push(current);
  if (points.length === 1 && boxContainsPoint(box, points[0] as Vec2)) {
    runs.push([points[0] as Vec2]);
  }
  return runs;
}

type SideTest = (point: Vec2) => boolean;

function intersectWithSide(a: Vec2, b: Vec2, side: number, box: PlaneBox): Vec2 {
  switch (side) {
    case OUTCODE_LEFT: {
      const t = (box.minX - a.x) / (b.x - a.x);
      return vec2(box.minX, a.y + t * (b.y - a.y));
    }
    case OUTCODE_RIGHT: {
      const t = (box.maxX - a.x) / (b.x - a.x);
      return vec2(box.maxX, a.y + t * (b.y - a.y));
    }
    case OUTCODE_BELOW: {
      const t = (box.minY - a.y) / (b.y - a.y);
      return vec2(a.x + t * (b.x - a.x), box.minY);
    }
    default: {
      const t = (box.maxY - a.y) / (b.y - a.y);
      return vec2(a.x + t * (b.x - a.x), box.maxY);
    }
  }
}

/**
 * Sutherland-Hodgman.
 *
 * One pass per box side. Each pass walks the ring, keeping every vertex on the
 * inner side of the line and emitting the crossing point wherever an edge
 * changes side.
 *
 * The ring must be simple. A ring that crosses itself has no well-defined
 * interior for the algorithm to keep, and the shoelace area of what comes back
 * can exceed the shoelace area of what went in.
 *
 * The algorithm produces degenerate connecting edges when the input is concave
 * and the true result would be several disjoint pieces: the connecting edge is
 * traversed once in each direction, contributes nothing to the area, and is
 * left in place. Separating those pieces needs a different algorithm and this
 * package does not offer one.
 */
export function clipRingToBox(ring: Ring, box: PlaneBox): Ring {
  let output: Vec2[] = [...openRing(ring)];
  const sides: Array<[number, SideTest]> = [
    [OUTCODE_LEFT, (p) => p.x >= box.minX],
    [OUTCODE_RIGHT, (p) => p.x <= box.maxX],
    [OUTCODE_BELOW, (p) => p.y >= box.minY],
    [OUTCODE_ABOVE, (p) => p.y <= box.maxY],
  ];

  for (const [side, inside] of sides) {
    if (output.length === 0) return [];
    const input = output;
    output = [];
    for (let i = 0; i < input.length; i += 1) {
      const current = input[i] as Vec2;
      const previous = input[(i + input.length - 1) % input.length] as Vec2;
      const currentIn = inside(current);
      const previousIn = inside(previous);
      if (currentIn) {
        if (!previousIn) output.push(intersectWithSide(previous, current, side, box));
        output.push(current);
      } else if (previousIn) {
        output.push(intersectWithSide(previous, current, side, box));
      }
    }
  }
  return output;
}

/** Whether the box lies wholly inside the ring, touching or crossing nothing. */
export function boxInsideRing(box: PlaneBox, ring: Ring): boolean {
  const clipped = clipRingToBox(ring, box);
  if (clipped.length < 3) return false;
  return clipped.every((point) => boxContainsPoint(box, point));
}

/** Clip a polygon's outer ring and each of its holes to the box. */
export function clipPolygonRingsToBox(
  outer: Ring,
  holes: readonly Ring[],
  box: PlaneBox,
): { readonly outer: Ring; readonly holes: readonly Ring[] } {
  const clippedOuter = clipRingToBox(outer, box);
  if (clippedOuter.length < 3) return { outer: [], holes: [] };
  const clippedHoles: Ring[] = [];
  for (const hole of holes) {
    const clipped = clipRingToBox(hole, box);
    if (clipped.length >= 3) clippedHoles.push(clipped);
  }
  return { outer: clippedOuter, holes: clippedHoles };
}
