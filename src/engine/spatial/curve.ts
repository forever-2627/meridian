import { require_ } from '../core/errors.js';
import type { Vec2 } from '../geometry/vector.js';

/**
 * The deepest grid the curve routines will work on.
 *
 * A side of `2^15` gives an index of at most 30 bits, which stays inside the
 * range JavaScript's bitwise operators treat as a signed 32-bit integer without
 * ever reaching the sign bit. Going one level deeper would make every index
 * negative above the halfway point, which is the kind of failure that shows up
 * as a sort silently running backwards.
 */
export const MAX_CURVE_ORDER = 15;

function assertOrder(order: number): number {
  require_(
    Number.isInteger(order) && order >= 1 && order <= MAX_CURVE_ORDER,
    'MALFORMED_INPUT',
    `curve order must be a whole number between 1 and ${MAX_CURVE_ORDER}`,
    { order },
  );
  return 1 << order;
}

function assertCell(x: number, y: number, side: number): void {
  require_(
    Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < side && y < side,
    'MALFORMED_INPUT',
    'curve coordinates must be whole numbers inside the grid',
    { x, y, side },
  );
}

/** Spread the low 15 bits of a value into every other bit position. */
function spread(value: number): number {
  let v = value & 0x7fff;
  v = (v | (v << 8)) & 0x00ff00ff;
  v = (v | (v << 4)) & 0x0f0f0f0f;
  v = (v | (v << 2)) & 0x33333333;
  v = (v | (v << 1)) & 0x55555555;
  return v;
}

/** Undo {@link spread}: gather every other bit back down. */
function gather(value: number): number {
  let v = value & 0x55555555;
  v = (v | (v >> 1)) & 0x33333333;
  v = (v | (v >> 2)) & 0x0f0f0f0f;
  v = (v | (v >> 4)) & 0x00ff00ff;
  v = (v | (v >> 8)) & 0x0000ffff;
  return v;
}

/**
 * Morton order: interleave the bits of the two coordinates, x in the even
 * positions and y in the odd.
 *
 * Cheap, and it jumps. Crossing a power-of-two boundary can move the index by
 * most of the range, so two cells that are neighbours in the plane are
 * sometimes at opposite ends of the ordering.
 */
export function mortonIndex(x: number, y: number, order: number): number {
  const side = assertOrder(order);
  assertCell(x, y, side);
  return spread(x) | (spread(y) << 1);
}

/** Recover the coordinates a Morton index was built from. */
export function mortonPoint(index: number, order: number): { x: number; y: number } {
  const side = assertOrder(order);
  require_(
    Number.isInteger(index) && index >= 0 && index < side * side,
    'MALFORMED_INPUT',
    'index lies outside the grid',
    { index, cells: side * side },
  );
  return { x: gather(index), y: gather(index >> 1) };
}

/**
 * The Hilbert curve index of a cell.
 *
 * Walks the grid from the coarsest level down, reading two bits of the index at
 * each level and rotating the remaining coordinates into the orientation that
 * level's quadrant imposes. The rotation is what buys the curve its continuity:
 * consecutive indices are always adjacent cells, which Morton order does not
 * manage.
 */
export function hilbertIndex(x: number, y: number, order: number): number {
  const side = assertOrder(order);
  assertCell(x, y, side);
  let rx = 0;
  let ry = 0;
  let cx = x;
  let cy = y;
  let index = 0;
  for (let step = side >> 1; step > 0; step >>= 1) {
    rx = (cx & step) > 0 ? 1 : 0;
    ry = (cy & step) > 0 ? 1 : 0;
    index += step * step * ((3 * rx) ^ ry);
    // Rotate the quadrant so the next level is read in its own frame. The
    // reflection is about the whole grid, not the current step: the forward
    // walk reflects against `side`, and only the inverse walk below reflects
    // against the step it is rebuilding.
    if (ry === 0) {
      if (rx === 1) {
        cx = side - 1 - cx;
        cy = side - 1 - cy;
      }
      const swap = cx;
      cx = cy;
      cy = swap;
    }
  }
  return index;
}

/** Recover the cell a Hilbert index names. */
export function hilbertPoint(index: number, order: number): { x: number; y: number } {
  const side = assertOrder(order);
  require_(
    Number.isInteger(index) && index >= 0 && index < side * side,
    'MALFORMED_INPUT',
    'index lies outside the grid',
    { index, cells: side * side },
  );
  let x = 0;
  let y = 0;
  let remaining = index;
  for (let step = 1; step < side; step <<= 1) {
    const rx = 1 & (remaining >> 1);
    const ry = 1 & (remaining ^ rx);
    if (ry === 0) {
      if (rx === 1) {
        x = step - 1 - x;
        y = step - 1 - y;
      }
      const swap = x;
      x = y;
      y = swap;
    }
    x += step * rx;
    y += step * ry;
    remaining >>= 2;
  }
  return { x, y };
}

/** How far apart two cells are on the grid, measured along the axes. */
export function manhattan(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/**
 * Quantise a real coordinate into a grid cell of the given order.
 *
 * The extent is inclusive at both ends, so the maximum maps to the last cell
 * rather than one past it. A zero-width extent puts everything in cell zero,
 * which is the only sensible answer and not an error.
 */
export function quantise(value: number, min: number, max: number, order: number): number {
  const side = assertOrder(order);
  require_(Number.isFinite(value), 'MALFORMED_INPUT', 'value must be finite', { value });
  require_(min <= max, 'INVALID_BOUNDS', 'the extent must not be inverted', { min, max });
  if (max === min) return 0;
  const scaled = Math.floor(((value - min) / (max - min)) * side);
  return Math.max(0, Math.min(side - 1, scaled));
}

/**
 * Sort an array of points along the Hilbert curve, returning the permutation
 * rather than the points.
 *
 * Indices are what a caller wants: the points are almost always accompanied by
 * a parallel array of whatever they represent, and reordering both from one
 * permutation is cheaper and less error-prone than reordering each separately.
 *
 * Ties are broken by the original index, so the result is a stable ordering and
 * two runs over the same input agree.
 */
export function orderPointsAlongCurve(points: readonly Vec2[], order = 12): number[] {
  assertOrder(order);
  if (points.length === 0) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    require_(
      Number.isFinite(point.x) && Number.isFinite(point.y),
      'MALFORMED_INPUT',
      'coordinates must be finite',
      { x: point.x, y: point.y },
    );
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  const keys = points.map((point) =>
    hilbertIndex(quantise(point.x, minX, maxX, order), quantise(point.y, minY, maxY, order), order),
  );
  return points
    .map((_, index) => index)
    .sort((a, b) => (keys[a] as number) - (keys[b] as number) || a - b);
}
