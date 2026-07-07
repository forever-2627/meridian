import { require_ } from '../core/errors.js';
import { latLng, type LatLng } from '../geodesy/types.js';
import { clipPolygonRingsToBox, clipPolylineToBox } from '../geometry/clip.js';
import { closeRing, openRing, boxContainsPoint, type PlaneBox } from '../geometry/polygon.js';
import { simplifyDouglasPeucker, simplifyRing } from '../geometry/simplify.js';
import { vec2, type Vec2 } from '../geometry/vector.js';
import type { Projection } from '../projection/types.js';
import { geometry as buildGeometry, type Geometry, type Position } from './geometry.js';

/**
 * The same seven types, in plane metres.
 *
 * A separate set rather than the geographic one reused, because the two are
 * confusable at every call site and mixing them is the single most common way to
 * put a feature somewhere it is not. The type names carry the difference.
 */
export type PlaneGeometry =
  | { readonly type: 'Point'; readonly coordinates: readonly Vec2[] }
  | { readonly type: 'LineString'; readonly coordinates: readonly Vec2[] }
  | { readonly type: 'MultiPoint'; readonly coordinates: readonly Vec2[] }
  | { readonly type: 'Polygon'; readonly coordinates: readonly (readonly Vec2[])[] }
  | { readonly type: 'MultiLineString'; readonly coordinates: readonly (readonly Vec2[])[] }
  | {
      readonly type: 'MultiPolygon';
      readonly coordinates: readonly (readonly (readonly Vec2[])[])[];
    }
  | { readonly type: 'GeometryCollection'; readonly geometries: readonly PlaneGeometry[] };

function toLatLng(value: Position): LatLng {
  return latLng(value[0], value[1]);
}

/**
 * Put a geometry on the plane of a projection.
 *
 * Elevation is dropped. A projection maps a position on the globe to a position
 * on a plane and says nothing about height, so carrying the third ordinate
 * through would suggest it had been transformed when it had merely been copied.
 */
export function projectGeometry(value: Geometry, projection: Projection): PlaneGeometry {
  const one = (p: Position): Vec2 => {
    const projected = projection.forward(toLatLng(p));
    return vec2(projected.x, projected.y);
  };
  switch (value.type) {
    case 'Point':
      return {
        type: 'Point',
        coordinates: value.coordinates.length === 0 ? [] : [one(value.coordinates as Position)],
      };
    case 'LineString':
    case 'MultiPoint':
      return { type: value.type, coordinates: value.coordinates.map(one) };
    case 'Polygon':
    case 'MultiLineString':
      return { type: value.type, coordinates: value.coordinates.map((part) => part.map(one)) };
    case 'MultiPolygon':
      return {
        type: value.type,
        coordinates: value.coordinates.map((polygon) => polygon.map((ring) => ring.map(one))),
      };
    case 'GeometryCollection':
      return {
        type: value.type,
        geometries: value.geometries.map((member) => projectGeometry(member, projection)),
      };
  }
}

/** Bring a plane geometry back to the globe, through the same projection. */
export function unprojectGeometry(value: PlaneGeometry, projection: Projection): Geometry {
  const one = (p: Vec2): readonly number[] => {
    const back = projection.inverse({ x: p.x, y: p.y });
    return [back.lon, back.lat];
  };
  switch (value.type) {
    case 'Point':
      return buildGeometry(
        'Point',
        value.coordinates.length === 0 ? [] : one(value.coordinates[0] as Vec2),
      );
    case 'LineString':
    case 'MultiPoint':
      return buildGeometry(value.type, value.coordinates.map(one));
    case 'Polygon':
    case 'MultiLineString':
      return buildGeometry(
        value.type,
        value.coordinates.map((part) => part.map(one)),
      );
    case 'MultiPolygon':
      return buildGeometry(
        value.type,
        value.coordinates.map((polygon) => polygon.map((ring) => ring.map(one))),
      );
    case 'GeometryCollection':
      return buildGeometry(
        value.type,
        value.geometries.map((member) => unprojectGeometry(member, projection)),
      );
  }
}

/**
 * Run a ring through the geometry package and bring it back closed.
 *
 * The two halves of the engine disagree on purpose: the geometry package stores
 * a ring open, because that removes a whole class of off-by-one from every
 * consumer of it, and both interchange formats store it closed, because that is
 * what they specify. Neither is going to change, so the conversion lives here,
 * at the one boundary they meet at, rather than being remembered at each call.
 */
function throughOpen(
  ring: readonly Vec2[],
  transform: (open: readonly Vec2[]) => readonly Vec2[],
): readonly Vec2[] {
  const result = transform(openRing(ring));
  return result.length === 0 ? result : closeRing(result);
}

/**
 * Drop detail finer than a tolerance, in the units the geometry is in.
 *
 * Points are left alone: there is no detail in a point to drop, and a tolerance
 * large enough to merge two of them would be deciding they are the same feature,
 * which is not a question about geometry.
 */
export function simplifyPlaneGeometry(value: PlaneGeometry, tolerance: number): PlaneGeometry {
  require_(
    Number.isFinite(tolerance) && tolerance >= 0,
    'MALFORMED_INPUT',
    'a tolerance must be a finite non-negative distance',
    { tolerance },
  );
  switch (value.type) {
    case 'Point':
    case 'MultiPoint':
      return value;
    case 'LineString':
      return {
        type: value.type,
        coordinates: simplifyDouglasPeucker(value.coordinates, tolerance),
      };
    case 'MultiLineString':
      return {
        type: value.type,
        coordinates: value.coordinates.map((line) => simplifyDouglasPeucker(line, tolerance)),
      };
    case 'Polygon':
      return {
        type: value.type,
        coordinates: value.coordinates.map((ring) =>
          throughOpen(ring, (open) => simplifyRing(open, tolerance)),
        ),
      };
    case 'MultiPolygon':
      return {
        type: value.type,
        coordinates: value.coordinates.map((polygon) =>
          polygon.map((ring) => throughOpen(ring, (open) => simplifyRing(open, tolerance))),
        ),
      };
    case 'GeometryCollection':
      return {
        type: value.type,
        geometries: value.geometries.map((member) => simplifyPlaneGeometry(member, tolerance)),
      };
  }
}

/**
 * Clip one polygon's rings, exterior first then holes.
 *
 * An exterior clipped away takes its holes with it. A hole surviving its own
 * exterior would be a shape with nothing to be a hole in, which the ring list
 * cannot represent and which downstream would read as a solid.
 */
function clipRings(
  rings: readonly (readonly Vec2[])[],
  box: PlaneBox,
): readonly (readonly Vec2[])[] | null {
  const outer = rings[0];
  if (outer === undefined) return null;
  const clipped = clipPolygonRingsToBox(openRing(outer), rings.slice(1).map(openRing), box);
  if (clipped.outer.length === 0) return null;
  return [closeRing(clipped.outer), ...clipped.holes.map(closeRing)];
}

/**
 * Cut a geometry to a box, dropping whatever falls outside it.
 *
 * A line may come back as several, since a box can cut one into pieces, and the
 * result is widened to the multi form for exactly that reason rather than
 * keeping only the longest piece. Null means nothing survived, which is a
 * different answer from an empty geometry and is worth being able to tell apart.
 */
export function clipPlaneGeometry(value: PlaneGeometry, box: PlaneBox): PlaneGeometry | null {
  switch (value.type) {
    case 'Point':
    case 'MultiPoint': {
      const kept = value.coordinates.filter((point) => boxContainsPoint(box, point));
      return kept.length === 0 ? null : { type: value.type, coordinates: kept };
    }
    case 'LineString': {
      const pieces = clipPolylineToBox(value.coordinates, box);
      if (pieces.length === 0) return null;
      if (pieces.length === 1) return { type: 'LineString', coordinates: pieces[0] as Vec2[] };
      return { type: 'MultiLineString', coordinates: pieces };
    }
    case 'MultiLineString': {
      const pieces = value.coordinates.flatMap((line) => clipPolylineToBox(line, box));
      return pieces.length === 0 ? null : { type: 'MultiLineString', coordinates: pieces };
    }
    case 'Polygon': {
      const rings = clipRings(value.coordinates, box);
      return rings === null ? null : { type: 'Polygon', coordinates: rings };
    }
    case 'MultiPolygon': {
      const polygons = value.coordinates
        .map((polygon) => clipRings(polygon, box))
        .filter((polygon): polygon is readonly (readonly Vec2[])[] => polygon !== null);
      return polygons.length === 0 ? null : { type: 'MultiPolygon', coordinates: polygons };
    }
    case 'GeometryCollection': {
      const members = value.geometries
        .map((member) => clipPlaneGeometry(member, box))
        .filter((member): member is PlaneGeometry => member !== null);
      return members.length === 0 ? null : { type: 'GeometryCollection', geometries: members };
    }
  }
}

/** Every plane point in a geometry, in the order it is written. */
export function planePositionsOf(value: PlaneGeometry): Vec2[] {
  switch (value.type) {
    case 'Point':
    case 'LineString':
    case 'MultiPoint':
      return [...value.coordinates];
    case 'Polygon':
    case 'MultiLineString':
      return value.coordinates.flatMap((part) => [...part]);
    case 'MultiPolygon':
      return value.coordinates.flatMap((polygon) => polygon.flatMap((ring) => [...ring]));
    case 'GeometryCollection':
      return value.geometries.flatMap(planePositionsOf);
  }
}

/** The extent of a plane geometry, or null when it holds nothing. */
export function planeBoundsOf(value: PlaneGeometry): PlaneBox | null {
  const points = planePositionsOf(value);
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { minX, minY, maxX, maxY };
}
