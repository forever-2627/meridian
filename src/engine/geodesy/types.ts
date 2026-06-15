import { GeoError } from '../core/errors.js';
import { assertLatitude, normalizeLongitude } from '../core/units.js';

/** A position on the globe. Longitude first, matching GeoJSON. */
export interface LatLng {
  readonly lon: number;
  readonly lat: number;
}

/** A position in array form, `[lon, lat]`. */
export type Position = readonly [lon: number, lat: number];

/**
 * A bounding box in degrees. `west > east` means the box crosses the
 * antimeridian, which is legal; `north < south` is not.
 */
export interface Bounds {
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/**
 * Build a position, folding the longitude and refusing a latitude outside
 * `[-90, 90]`.
 */
export function latLng(lon: number, lat: number): LatLng {
  return { lon: normalizeLongitude(lon), lat: assertLatitude(lat) };
}

/** Build a position from `[lon, lat]`. */
export function fromPosition(position: Position): LatLng {
  return latLng(position[0], position[1]);
}

/** Render a position as `[lon, lat]`. */
export function toPosition(point: LatLng): Position {
  return [point.lon, point.lat];
}

/** Two positions naming the same place to within `epsilon` degrees. */
export function samePlace(a: LatLng, b: LatLng, epsilon = 1e-9): boolean {
  if (Math.abs(a.lat - b.lat) > epsilon) return false;
  // At the poles every longitude names the same place.
  if (Math.abs(a.lat) >= 90 - epsilon && Math.abs(b.lat) >= 90 - epsilon) return true;
  const dLon = Math.abs(normalizeLongitude(a.lon - b.lon));
  return dLon <= epsilon || Math.abs(dLon - 360) <= epsilon;
}

/** The point diametrically opposite `point`. */
export function antipode(point: LatLng): LatLng {
  return latLng(point.lon + 180, -point.lat);
}

/** Build a bounding box, refusing one whose north edge lies below its south. */
/**
 * Fold a bounds edge into `[-180, 180]`, a closed interval. Positions use the
 * half-open `[-180, 180)` so that a place has one spelling; a box edge needs
 * both, because a box from -180 to 180 spans the globe while one from -180 to
 * -180 is empty.
 */
function normalizeEdge(degrees: number): number {
  const folded = normalizeLongitude(degrees);
  return folded === -180 && degrees > 0 ? 180 : folded;
}

export function bounds(west: number, south: number, east: number, north: number): Bounds {
  if (![west, south, east, north].every(Number.isFinite)) {
    throw new GeoError('INVALID_BOUNDS', 'every bounds edge must be finite', {
      west,
      south,
      east,
      north,
    });
  }
  if (north < south) {
    throw new GeoError('INVALID_BOUNDS', 'north edge lies below south edge', { south, north });
  }
  assertLatitude(south);
  assertLatitude(north);
  return {
    west: normalizeEdge(west),
    south,
    east: normalizeEdge(east),
    north,
  };
}

/** `true` when the box spans the antimeridian. */
export function crossesAntimeridian(box: Bounds): boolean {
  return box.west > box.east;
}

/**
 * The box's longitudinal width in degrees, measured eastward from `west`. A box
 * crossing the antimeridian is the short way round, not 360 minus it.
 */
export function boundsWidth(box: Bounds): number {
  return crossesAntimeridian(box) ? box.east - box.west + 360 : box.east - box.west;
}

/** The box's latitudinal height in degrees. */
export function boundsHeight(box: Bounds): number {
  return box.north - box.south;
}

/**
 * The centre of the box. For a box crossing the antimeridian the centre is on
 * the far side of it, which is why the width is added to `west` rather than the
 * edges being averaged.
 */
export function boundsCenter(box: Bounds): LatLng {
  return latLng(box.west + boundsWidth(box) / 2, (box.south + box.north) / 2);
}

/** `true` when `point` lies inside the box, edges included. */
export function boundsContain(box: Bounds, point: LatLng): boolean {
  if (point.lat < box.south || point.lat > box.north) return false;
  const lon = normalizeLongitude(point.lon);
  return crossesAntimeridian(box)
    ? lon >= box.west || lon <= box.east
    : lon >= box.west && lon <= box.east;
}

/** The smallest box containing every position given. */
export function boundsOf(points: readonly LatLng[]): Bounds {
  if (points.length === 0) {
    throw new GeoError('EMPTY_GEOMETRY', 'cannot bound an empty set of positions');
  }
  let south = Infinity;
  let north = -Infinity;
  for (const p of points) {
    if (p.lat < south) south = p.lat;
    if (p.lat > north) north = p.lat;
  }
  // Longitudes are circular, so the narrowest span is found by sorting and
  // taking the largest gap: the box is everything except that gap.
  const lons = points.map((p) => normalizeLongitude(p.lon)).sort((a, b) => a - b);
  let gapStart = lons[lons.length - 1] as number;
  let gapEnd = lons[0] as number;
  let widest = (gapEnd as number) + 360 - (gapStart as number);
  for (let i = 1; i < lons.length; i += 1) {
    const gap = (lons[i] as number) - (lons[i - 1] as number);
    if (gap > widest) {
      widest = gap;
      gapStart = lons[i - 1] as number;
      gapEnd = lons[i] as number;
    }
  }
  return bounds(gapEnd, south, gapStart, north);
}

/** The smallest box containing both inputs. */
export function boundsUnion(a: Bounds, b: Bounds): Bounds {
  const south = Math.min(a.south, b.south);
  const north = Math.max(a.north, b.north);
  const corners = [
    latLng(a.west, north),
    latLng(a.east, north),
    latLng(b.west, north),
    latLng(b.east, north),
  ];
  const merged = boundsOf(corners);
  return bounds(merged.west, south, merged.east, north);
}

/** Grow the box by `degrees` on every side, clamping latitude at the poles. */
export function boundsPad(box: Bounds, degrees: number): Bounds {
  if (!Number.isFinite(degrees)) {
    throw new GeoError('INVALID_BOUNDS', 'padding must be finite', { degrees });
  }
  const south = Math.max(-90, box.south - degrees);
  const north = Math.min(90, box.north + degrees);
  if (boundsWidth(box) + degrees * 2 >= 360) {
    return bounds(-180, south, 180, north);
  }
  return bounds(box.west - degrees, south, box.east + degrees, north);
}

/** `true` when the two boxes share any area, edges included. */
export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  if (a.north < b.south || b.north < a.south) return false;
  const spans = (box: Bounds): Array<readonly [number, number]> =>
    crossesAntimeridian(box)
      ? [
          [box.west, 180],
          [-180, box.east],
        ]
      : [[box.west, box.east]];
  for (const [aw, ae] of spans(a)) {
    for (const [bw, be] of spans(b)) {
      if (aw <= be && bw <= ae) return true;
    }
  }
  return false;
}
