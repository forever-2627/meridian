import type { Geometry, Position } from './geometry.js';

/**
 * The pieces a geometry is made of, by the shape they draw.
 *
 * Every consumer of a geometry needs some version of these, and every one that
 * writes its own gets the multi- cases subtly differently: a `MultiPolygon`
 * flattened to rings loses which rings belong to which part, and two parts that
 * overlap then fill as though the overlap were a hole. They are written once
 * here so that a renderer, a hit test and an index all read a geometry the same
 * way.
 *
 * A geometry collection is deliberately empty in all of these. Its members can
 * be of any type, including further collections, so flattening one silently
 * merges shapes that were kept apart on purpose. A caller that wants a
 * collection's contents should walk it and ask about each member.
 */

/** Every position that draws a mark of its own. */
export function pointsOf(value: Geometry): readonly Position[] {
  if (value.type === 'Point') return [value.coordinates as Position];
  if (value.type === 'MultiPoint') return value.coordinates as readonly Position[];
  return [];
}

/** Every open path, which is to say every line and no ring. */
export function linesOf(value: Geometry): readonly (readonly Position[])[] {
  if (value.type === 'LineString') return [value.coordinates as readonly Position[]];
  if (value.type === 'MultiLineString') {
    return value.coordinates as readonly (readonly Position[])[];
  }
  return [];
}

/**
 * Every polygon, each as its outer ring followed by its holes.
 *
 * Grouped rather than flattened, because which rings belong together is the
 * whole of what tells a hole from a separate part.
 */
export function shapesOf(value: Geometry): readonly (readonly (readonly Position[])[])[] {
  if (value.type === 'Polygon') return [value.coordinates as readonly (readonly Position[])[]];
  if (value.type === 'MultiPolygon') {
    return value.coordinates as readonly (readonly (readonly Position[])[])[];
  }
  return [];
}

/** Every ring of every polygon, flattened, for the cases that draw them alike. */
export function ringsOf(value: Geometry): readonly (readonly Position[])[] {
  const out: (readonly Position[])[] = [];
  for (const shape of shapesOf(value)) out.push(...shape);
  return out;
}

/** Every path a stroke would follow: the lines, and the rings as closed paths. */
export function pathsOf(value: Geometry): readonly (readonly Position[])[] {
  return [...linesOf(value), ...ringsOf(value)];
}

/** Every position a geometry carries, whatever part it belongs to. */
export function allPositions(value: Geometry): readonly Position[] {
  const out: Position[] = [...pointsOf(value)];
  for (const path of pathsOf(value)) out.push(...path);
  return out;
}

/** Whether a geometry has anything at all to draw. */
export function hasParts(value: Geometry): boolean {
  return pointsOf(value).length > 0 || pathsOf(value).length > 0;
}
