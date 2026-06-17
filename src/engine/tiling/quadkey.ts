import { GeoError } from '../core/errors.js';
import { assertZoom, isValidTile, tile, type Tile } from './tile.js';

/**
 * The quadkey of a tile: one digit per zoom level, each naming the quadrant
 * taken at that level. `0` is north-west, `1` north-east, `2` south-west and
 * `3` south-east.
 *
 * Zoom 0 has the empty quadkey. That is a real quadkey — the whole world — and
 * not a missing value.
 */
export function tileToQuadkey(t: Tile): string {
  if (!isValidTile(t)) {
    throw new GeoError('INVALID_TILE', 'not a valid tile', { ...t });
  }
  let quadkey = '';
  for (let level = t.z; level > 0; level -= 1) {
    const mask = 1 << (level - 1);
    let digit = 0;
    if ((t.x & mask) !== 0) digit += 1;
    if ((t.y & mask) !== 0) digit += 2;
    quadkey += String(digit);
  }
  return quadkey;
}

/** The tile a quadkey names. The empty string is zoom 0's tile. */
export function quadkeyToTile(quadkey: string): Tile {
  if (!/^[0-3]*$/.test(quadkey)) {
    throw new GeoError('MALFORMED_INPUT', 'a quadkey is a string of digits 0 to 3', { quadkey });
  }
  const z = quadkey.length;
  assertZoom(z);
  let x = 0;
  let y = 0;
  for (let i = 0; i < z; i += 1) {
    const mask = 1 << (z - i - 1);
    const digit = quadkey.charCodeAt(i) - 48;
    if ((digit & 1) !== 0) x |= mask;
    if ((digit & 2) !== 0) y |= mask;
  }
  return tile(x, y, z);
}

/**
 * `true` when `descendant` lies inside `ancestor`, decided by prefix.
 *
 * This is the property that makes quadkeys worth having: containment is a string
 * comparison, with no arithmetic and no zoom-difference bookkeeping.
 */
export function quadkeyContains(ancestor: string, descendant: string): boolean {
  return descendant.startsWith(ancestor);
}

/** The quadkey of the containing tile one level up; `null` for the empty key. */
export function quadkeyParent(quadkey: string): string | null {
  if (!/^[0-3]*$/.test(quadkey)) {
    throw new GeoError('MALFORMED_INPUT', 'a quadkey is a string of digits 0 to 3', { quadkey });
  }
  return quadkey.length === 0 ? null : quadkey.slice(0, -1);
}

/** The four quadkeys one level down, in digit order. */
export function quadkeyChildren(quadkey: string): readonly string[] {
  if (!/^[0-3]*$/.test(quadkey)) {
    throw new GeoError('MALFORMED_INPUT', 'a quadkey is a string of digits 0 to 3', { quadkey });
  }
  assertZoom(quadkey.length + 1);
  return ['0', '1', '2', '3'].map((digit) => quadkey + digit);
}

/**
 * The longest quadkey that contains both tiles: the deepest tile they share.
 * The empty string when they share nothing but the world.
 */
export function commonAncestorQuadkey(a: string, b: string): string {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
  return a.slice(0, i);
}
