import type { Geometry, Position } from './geometry.js';

/**
 * Twice the signed area of a ring, positive when it is counter-clockwise.
 *
 * The shoelace sum on longitude and latitude directly. That is not an area on
 * the sphere and is not meant to be — winding is a question about the order the
 * positions are written in, and any consistent orientation test answers it.
 */
export function signedRingArea(ring: readonly Position[]): number {
  let total = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i] as Position;
    const [x2, y2] = ring[i + 1] as Position;
    total += x1 * y2 - x2 * y1;
  }
  return total;
}

/** Whether a ring is written counter-clockwise. A degenerate ring reads as clockwise. */
export function isCounterClockwise(ring: readonly Position[]): boolean {
  return signedRingArea(ring) > 0;
}

/**
 * The same ring written the other way round.
 *
 * The first position stays first. Reversing the whole array would move it, and
 * a ring is closed by its last position repeating its first, so the naive
 * reversal leaves a ring that is still closed but starts somewhere else — a
 * difference nothing downstream should have to know about.
 */
export function reverseRing(ring: readonly Position[]): readonly Position[] {
  if (ring.length < 2) return ring;
  const body = ring.slice(0, ring.length - 1);
  const first = body[0] as Position;
  const rest = body.slice(1).reverse();
  return Object.freeze([first, ...rest, first]);
}

function orient(ring: readonly Position[], counterClockwise: boolean): readonly Position[] {
  return isCounterClockwise(ring) === counterClockwise ? ring : reverseRing(ring);
}

/**
 * Rewrite a polygon's rings to the right-hand rule.
 *
 * Exterior counter-clockwise, holes clockwise. The first ring is taken as the
 * exterior on position rather than on area: a polygon whose largest ring is not
 * written first is malformed in a way that reordering would paper over, and the
 * hole would then silently become the shape.
 */
export function normalisePolygonWinding(
  rings: readonly (readonly Position[])[],
): readonly (readonly Position[])[] {
  return Object.freeze(rings.map((ring, index) => orient(ring, index === 0)));
}

/** Rewrite every polygon in a geometry to the right-hand rule, leaving the rest alone. */
export function normaliseWinding(value: Geometry): Geometry {
  switch (value.type) {
    case 'Polygon':
      return Object.freeze({
        type: 'Polygon' as const,
        coordinates: normalisePolygonWinding(value.coordinates),
      });
    case 'MultiPolygon':
      return Object.freeze({
        type: 'MultiPolygon' as const,
        coordinates: Object.freeze(value.coordinates.map(normalisePolygonWinding)),
      });
    case 'GeometryCollection':
      return Object.freeze({
        type: 'GeometryCollection' as const,
        geometries: Object.freeze(value.geometries.map(normaliseWinding)),
      });
    default:
      return value;
  }
}

/** Whether every polygon in a geometry already satisfies the right-hand rule. */
export function isWindingNormalised(value: Geometry): boolean {
  switch (value.type) {
    case 'Polygon':
      return value.coordinates.every((ring, i) => isCounterClockwise(ring) === (i === 0));
    case 'MultiPolygon':
      return value.coordinates.every((polygon) =>
        polygon.every((ring, i) => isCounterClockwise(ring) === (i === 0)),
      );
    case 'GeometryCollection':
      return value.geometries.every(isWindingNormalised);
    default:
      return true;
  }
}
