import { GeoError } from '../core/errors.js';

/**
 * A tile in the pyramid. `x` counts eastward from the west edge of the world,
 * `y` counts **southward** from the north edge, and `z` is the zoom level.
 */
export interface Tile {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** The four compass directions a tile has a neighbour in. */
export type Direction = 'north' | 'south' | 'east' | 'west';

/** The number of tiles along one edge of the grid at zoom `z`. */
export function gridSize(z: number): number {
  assertZoom(z);
  return 2 ** z;
}

/** Reject a zoom level that is not a non-negative integer within range. */
export function assertZoom(z: number): number {
  if (!Number.isInteger(z) || z < 0 || z > 30) {
    throw new GeoError('INVALID_ZOOM', 'zoom must be an integer in [0, 30]', { z });
  }
  return z;
}

/** `true` when the tile's coordinates lie inside the grid its zoom defines. */
export function isValidTile(tile: Tile): boolean {
  if (!Number.isInteger(tile.z) || tile.z < 0 || tile.z > 30) return false;
  if (!Number.isInteger(tile.x) || !Number.isInteger(tile.y)) return false;
  const size = 2 ** tile.z;
  return tile.x >= 0 && tile.x < size && tile.y >= 0 && tile.y < size;
}

/** Build a tile, refusing coordinates outside the grid. */
export function tile(x: number, y: number, z: number): Tile {
  const candidate = { x, y, z };
  if (!isValidTile(candidate)) {
    throw new GeoError('INVALID_TILE', 'tile coordinates lie outside the grid for this zoom', {
      x,
      y,
      z,
      gridSize: Number.isInteger(z) && z >= 0 && z <= 30 ? 2 ** z : null,
    });
  }
  return candidate;
}

/** Two tiles naming the same tile. */
export function sameTile(a: Tile, b: Tile): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

/** A tile rendered as `z/x/y`, the form every tile URL uses. */
export function formatTile(t: Tile): string {
  return `${t.z}/${t.x}/${t.y}`;
}

/** Parse `z/x/y` back into a tile. */
export function parseTile(text: string): Tile {
  const parts = text.trim().split('/');
  if (parts.length !== 3) {
    throw new GeoError('MALFORMED_INPUT', 'expected z/x/y', { text });
  }
  const [z, x, y] = parts.map((part) => {
    if (!/^-?\d+$/.test(part)) {
      throw new GeoError('MALFORMED_INPUT', 'expected z/x/y with integer parts', { text });
    }
    return Number.parseInt(part, 10);
  }) as [number, number, number];
  return tile(x, y, z);
}

/**
 * Wrap `x` into the grid, so that a viewer drawing world copies can ask for the
 * tile a column past the edge.
 *
 * This is deliberately not done inside `tile`. The world wraps, but an
 * off-by-one in a coverage loop does not become correct by wrapping — it becomes
 * a tile from the wrong side of the world, which looks like real data.
 */
export function wrapTileX(t: Tile): Tile {
  assertZoom(t.z);
  const size = 2 ** t.z;
  const x = ((t.x % size) + size) % size;
  return tile(x, t.y, t.z);
}

/** The tile one level up that contains this one; `null` at zoom 0. */
export function tileParent(t: Tile): Tile | null {
  if (!isValidTile(t)) {
    throw new GeoError('INVALID_TILE', 'not a valid tile', { ...t });
  }
  if (t.z === 0) return null;
  return tile(Math.floor(t.x / 2), Math.floor(t.y / 2), t.z - 1);
}

/** The tile `levels` levels up that contains this one; `null` if that is above zoom 0. */
export function tileAncestor(t: Tile, levels: number): Tile | null {
  if (!Number.isInteger(levels) || levels < 0) {
    throw new GeoError('MALFORMED_INPUT', 'levels must be a non-negative integer', { levels });
  }
  if (levels > t.z) return null;
  const factor = 2 ** levels;
  return tile(Math.floor(t.x / factor), Math.floor(t.y / factor), t.z - levels);
}

/** The four tiles one level down, in quadkey digit order: NW, NE, SW, SE. */
export function tileChildren(t: Tile): readonly Tile[] {
  if (!isValidTile(t)) {
    throw new GeoError('INVALID_TILE', 'not a valid tile', { ...t });
  }
  if (t.z >= 30) {
    throw new GeoError('INVALID_ZOOM', 'no children below the deepest zoom', { z: t.z });
  }
  const x = t.x * 2;
  const y = t.y * 2;
  return [
    tile(x, y, t.z + 1),
    tile(x + 1, y, t.z + 1),
    tile(x, y + 1, t.z + 1),
    tile(x + 1, y + 1, t.z + 1),
  ];
}

/** `true` when `descendant` lies inside `ancestor`. A tile contains itself. */
export function tileContains(ancestor: Tile, descendant: Tile): boolean {
  if (descendant.z < ancestor.z) return false;
  const factor = 2 ** (descendant.z - ancestor.z);
  return (
    Math.floor(descendant.x / factor) === ancestor.x &&
    Math.floor(descendant.y / factor) === ancestor.y
  );
}

/**
 * The tile one step in a compass direction.
 *
 * `x` wraps, because the world does. `y` does not, because there is nothing
 * north of the north edge; stepping off it returns `null` rather than a tile
 * from the far side of the pole.
 */
export function tileNeighbour(t: Tile, direction: Direction): Tile | null {
  if (!isValidTile(t)) {
    throw new GeoError('INVALID_TILE', 'not a valid tile', { ...t });
  }
  const size = 2 ** t.z;
  switch (direction) {
    case 'east':
      return tile((t.x + 1) % size, t.y, t.z);
    case 'west':
      return tile((t.x - 1 + size) % size, t.y, t.z);
    case 'north':
      return t.y === 0 ? null : tile(t.x, t.y - 1, t.z);
    case 'south':
      return t.y === size - 1 ? null : tile(t.x, t.y + 1, t.z);
  }
}

/** Every neighbour that exists, in compass order. */
export function tileNeighbours(t: Tile): readonly Tile[] {
  const directions: Direction[] = ['north', 'east', 'south', 'west'];
  const found: Tile[] = [];
  for (const direction of directions) {
    const neighbour = tileNeighbour(t, direction);
    if (neighbour) found.push(neighbour);
  }
  return found;
}
