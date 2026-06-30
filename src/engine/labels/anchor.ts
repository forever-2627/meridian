import { require_ } from '../core/errors.js';
import { planeBox, type PlaneBox } from '../geometry/polygon.js';
import { vec2, type Vec2 } from '../geometry/vector.js';

/**
 * Which part of a label sits on the position.
 *
 * The name says where the *label* goes, not which of its corners is pinned, so
 * `top` puts the label above the point. The other reading — `top` meaning "the
 * top of the label is on the point" — is the same set of names for the opposite
 * placements, and mixing them up puts every label on the wrong side of its
 * marker while each one individually looks deliberate.
 */
export type Anchor =
  | 'centre'
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

/** Every anchor, in a fixed order so a caller can iterate them repeatably. */
export const ANCHORS: readonly Anchor[] = [
  'centre',
  'top',
  'bottom',
  'left',
  'right',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
];

const FACTORS: Readonly<Record<Anchor, readonly [number, number]>> = {
  centre: [-0.5, -0.5],
  top: [-0.5, -1],
  bottom: [-0.5, 0],
  left: [-1, -0.5],
  right: [0, -0.5],
  'top-left': [-1, -1],
  'top-right': [0, -1],
  'bottom-left': [-1, 0],
  'bottom-right': [0, 0],
};

const OPPOSITES: Readonly<Record<Anchor, Anchor>> = {
  centre: 'centre',
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
  'top-left': 'bottom-right',
  'top-right': 'bottom-left',
  'bottom-left': 'top-right',
  'bottom-right': 'top-left',
};

/** Whether a string names an anchor. */
export function isAnchor(value: string): value is Anchor {
  return Object.prototype.hasOwnProperty.call(FACTORS, value);
}

/** The multipliers of width and height that take the point to the box's top-left corner. */
export function anchorFactors(anchor: Anchor): Vec2 {
  const factors = FACTORS[anchor];
  require_(factors !== undefined, 'MALFORMED_INPUT', 'not an anchor', { anchor });
  return vec2(factors[0], factors[1]);
}

/** The offset from the position to the box's top-left corner, in screen pixels. */
export function anchorOffset(anchor: Anchor, width: number, height: number): Vec2 {
  require_(
    Number.isFinite(width) && Number.isFinite(height) && width >= 0 && height >= 0,
    'MALFORMED_INPUT',
    'a label size must be finite and not negative',
    { width, height },
  );
  const factors = anchorFactors(anchor);
  return vec2(factors.x * width, factors.y * height);
}

/**
 * Where a label of this size sits when anchored at a point.
 *
 * `offset` is added in screen axes and is not turned with the map. A label sits
 * above its marker on the display whatever the bearing, which is what keeps a
 * rotating map readable; rotating the offset would swing every label around its
 * point as the map turns.
 */
export function boxForAnchor(
  point: Vec2,
  width: number,
  height: number,
  anchor: Anchor,
  offset: Vec2 = vec2(0, 0),
): PlaneBox {
  const corner = anchorOffset(anchor, width, height);
  const x = point.x + corner.x + offset.x;
  const y = point.y + corner.y + offset.y;
  return planeBox(x, y, x + width, y + height);
}

/** The anchor on the other side of the point. */
export function oppositeAnchor(anchor: Anchor): Anchor {
  const opposite = OPPOSITES[anchor];
  require_(opposite !== undefined, 'MALFORMED_INPUT', 'not an anchor', { anchor });
  return opposite;
}

/**
 * The anchor that puts a label on the side `direction` points to.
 *
 * Screen axes, so y grows downward and a direction of `(0, -1)` is `top`. The
 * eight sectors are 45 degrees wide and a direction on a boundary takes the
 * later one, which keeps the mapping single-valued rather than merely usually
 * single-valued. A direction of no length gives `centre`.
 */
export function anchorTowards(direction: Vec2): Anchor {
  if (direction.x === 0 && direction.y === 0) return 'centre';
  const angle = Math.atan2(direction.x, -direction.y);
  const sector = Math.round((angle / (Math.PI / 4) + 8) % 8) % 8;
  const wheel: readonly Anchor[] = [
    'top',
    'top-right',
    'right',
    'bottom-right',
    'bottom',
    'bottom-left',
    'left',
    'top-left',
  ];
  return wheel[sector] ?? 'centre';
}

/**
 * The anchors to try, in order, starting from a preferred one.
 *
 * The preference comes first and the rest follow it round the wheel, nearest
 * first, so a label pushed off its first choice lands beside it rather than on
 * the far side of the point. `centre` is offered last, because a label on top of
 * its own marker hides it.
 */
export function anchorsAround(preferred: Anchor): readonly Anchor[] {
  if (preferred === 'centre') return ANCHORS;
  const wheel: readonly Anchor[] = [
    'top',
    'top-right',
    'right',
    'bottom-right',
    'bottom',
    'bottom-left',
    'left',
    'top-left',
  ];
  const start = wheel.indexOf(preferred);
  require_(start >= 0, 'MALFORMED_INPUT', 'not an anchor', { preferred });
  const out: Anchor[] = [];
  for (let step = 0; step < wheel.length; step += 1) {
    const forward = wheel[(start + step) % wheel.length];
    const backward = wheel[(start - step + wheel.length) % wheel.length];
    if (forward !== undefined && !out.includes(forward)) out.push(forward);
    if (backward !== undefined && !out.includes(backward)) out.push(backward);
  }
  out.push('centre');
  return out;
}
