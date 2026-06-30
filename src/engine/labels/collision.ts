import { require_ } from '../core/errors.js';
import { toRadians } from '../core/units.js';
import { planeBox, type PlaneBox } from '../geometry/polygon.js';
import { rotateAround, vec2, type Vec2 } from '../geometry/vector.js';

/**
 * A rectangle that may be turned.
 *
 * `angle` is in degrees and turns clockwise on screen, which is what a positive
 * angle looks like when y grows downward. A label drawn along a road takes the
 * road's angle; one pinned to a marker takes zero.
 */
export interface OrientedBox {
  readonly centre: Vec2;
  readonly width: number;
  readonly height: number;
  readonly angle: number;
}

/** Build an oriented box, refusing one with no usable size. */
export function orientedBox(centre: Vec2, width: number, height: number, angle = 0): OrientedBox {
  require_(
    Number.isFinite(width) && Number.isFinite(height) && width >= 0 && height >= 0,
    'MALFORMED_INPUT',
    'a box size must be finite and not negative',
    { width, height },
  );
  require_(Number.isFinite(angle), 'MALFORMED_INPUT', 'an angle must be finite', { angle });
  return { centre, width, height, angle };
}

/** An upright box turned into an oriented one. */
export function fromPlaneBox(box: PlaneBox, angle = 0): OrientedBox {
  return orientedBox(
    vec2((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2),
    box.maxX - box.minX,
    box.maxY - box.minY,
    angle,
  );
}

/** The four corners, clockwise from the top-left of the unturned rectangle. */
export function orientedCorners(box: OrientedBox): readonly Vec2[] {
  const hw = box.width / 2;
  const hh = box.height / 2;
  const upright = [
    vec2(box.centre.x - hw, box.centre.y - hh),
    vec2(box.centre.x + hw, box.centre.y - hh),
    vec2(box.centre.x + hw, box.centre.y + hh),
    vec2(box.centre.x - hw, box.centre.y + hh),
  ];
  if (isUpright(box)) return upright;
  const radians = toRadians(box.angle);
  return upright.map((corner) => rotateAround(corner, box.centre, radians));
}

/** Whether a box is square to the axes, to within a rounding error. */
function isUpright(box: OrientedBox): boolean {
  return Math.abs(box.angle % 360) < 1e-12 || Math.abs(Math.abs(box.angle % 360) - 360) < 1e-12;
}

/** The smallest upright box holding an oriented one. */
export function boundsOfOriented(box: OrientedBox): PlaneBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const corner of orientedCorners(box)) {
    if (corner.x < minX) minX = corner.x;
    if (corner.y < minY) minY = corner.y;
    if (corner.x > maxX) maxX = corner.x;
    if (corner.y > maxY) maxY = corner.y;
  }
  return planeBox(minX, minY, maxX, maxY);
}

/** The same box grown by `amount` on every side. */
export function padOriented(box: OrientedBox, amount: number): OrientedBox {
  require_(Number.isFinite(amount), 'MALFORMED_INPUT', 'padding must be finite', { amount });
  return orientedBox(
    box.centre,
    Math.max(0, box.width + 2 * amount),
    Math.max(0, box.height + 2 * amount),
    box.angle,
  );
}

interface Interval {
  readonly min: number;
  readonly max: number;
}

function projectOnto(corners: readonly Vec2[], axis: Vec2): Interval {
  let min = Infinity;
  let max = -Infinity;
  for (const corner of corners) {
    const value = corner.x * axis.x + corner.y * axis.y;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}

/** The two edge normals of a turned rectangle. The other two are parallel to these. */
function axesOf(box: OrientedBox): readonly Vec2[] {
  const radians = toRadians(box.angle);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [vec2(cos, sin), vec2(-sin, cos)];
}

/**
 * Whether two rectangles overlap, either of them turned.
 *
 * Two convex shapes miss each other exactly when some axis separates them, and
 * for rectangles the only axes worth testing are the edge normals — two per
 * rectangle, since each pair of opposite edges shares one.
 *
 * Touching does not count. Two labels sharing an edge are not overlapping, which
 * is what lets a caller pack them edge to edge by asking for no padding; the
 * padding is where clearance is expressed, not here.
 */
export function orientedBoxesOverlap(a: OrientedBox, b: OrientedBox): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  if (isUpright(a) && isUpright(b)) {
    const boxA = boundsOfOriented(a);
    const boxB = boundsOfOriented(b);
    return (
      boxA.minX < boxB.maxX &&
      boxB.minX < boxA.maxX &&
      boxA.minY < boxB.maxY &&
      boxB.minY < boxA.maxY
    );
  }
  const cornersA = orientedCorners(a);
  const cornersB = orientedCorners(b);
  for (const axis of [...axesOf(a), ...axesOf(b)]) {
    const spanA = projectOnto(cornersA, axis);
    const spanB = projectOnto(cornersB, axis);
    if (spanA.max <= spanB.min || spanB.max <= spanA.min) return false;
  }
  return true;
}

/** Whether a point lies inside a turned rectangle, edges excluded. */
export function orientedBoxContains(box: OrientedBox, point: Vec2): boolean {
  const local = rotateAround(point, box.centre, -toRadians(box.angle));
  return (
    Math.abs(local.x - box.centre.x) < box.width / 2 &&
    Math.abs(local.y - box.centre.y) < box.height / 2
  );
}

/** A box in the index, and what it belongs to. */
export interface IndexedBox {
  readonly id: string;
  readonly box: OrientedBox;
}

export const DEFAULT_CELL_SIZE = 64;

/**
 * The boxes already placed, in a uniform grid.
 *
 * A grid rather than the packed tree in the spatial package, because placement
 * inserts and queries alternately and the packed tree is built once from
 * everything it will ever hold. A cell about the size of a label means a query
 * touches a handful of cells.
 *
 * The cell size is not chosen automatically. The right value depends on the
 * caller's text, and guessing it from the first few labels would make the
 * result depend on the order they arrived in.
 */
export class CollisionIndex {
  readonly cellSize: number;
  private readonly cells = new Map<string, IndexedBox[]>();
  private readonly entries: IndexedBox[] = [];

  constructor(cellSize: number = DEFAULT_CELL_SIZE) {
    require_(
      Number.isFinite(cellSize) && cellSize > 0,
      'MALFORMED_INPUT',
      'a cell size must be positive',
      { cellSize },
    );
    this.cellSize = cellSize;
  }

  /** How many boxes the index holds. */
  get size(): number {
    return this.entries.length;
  }

  private *cellsFor(box: OrientedBox): Generator<string> {
    const bounds = boundsOfOriented(box);
    const fromX = Math.floor(bounds.minX / this.cellSize);
    const toX = Math.floor(bounds.maxX / this.cellSize);
    const fromY = Math.floor(bounds.minY / this.cellSize);
    const toY = Math.floor(bounds.maxY / this.cellSize);
    for (let y = fromY; y <= toY; y += 1) {
      for (let x = fromX; x <= toX; x += 1) yield `${x},${y}`;
    }
  }

  /** Everything whose cells a box touches. May include boxes it does not overlap. */
  query(box: OrientedBox): readonly IndexedBox[] {
    const seen = new Set<IndexedBox>();
    for (const key of this.cellsFor(box)) {
      for (const entry of this.cells.get(key) ?? []) seen.add(entry);
    }
    return [...seen];
  }

  /** Whether a box overlaps anything already in the index. */
  collides(box: OrientedBox): boolean {
    for (const entry of this.query(box)) {
      if (orientedBoxesOverlap(entry.box, box)) return true;
    }
    return false;
  }

  /** Put a box in, whether or not it collides. */
  insert(id: string, box: OrientedBox): void {
    const entry: IndexedBox = { id, box };
    this.entries.push(entry);
    for (const key of this.cellsFor(box)) {
      const cell = this.cells.get(key);
      if (cell === undefined) this.cells.set(key, [entry]);
      else cell.push(entry);
    }
  }

  /** Put a box in only if it is free, reporting whether it went in. */
  add(id: string, box: OrientedBox): boolean {
    if (this.collides(box)) return false;
    this.insert(id, box);
    return true;
  }

  /** Everything in the index, in the order it was inserted. */
  placed(): readonly IndexedBox[] {
    return [...this.entries];
  }

  /** Empty the index, keeping the cell size. */
  clear(): void {
    this.cells.clear();
    this.entries.length = 0;
  }
}
