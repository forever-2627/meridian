import { require_ } from '../engine/core/errors.js';
import { latLng } from '../engine/geodesy/types.js';
import type { Feature, Geometry, Position } from '../engine/format/geometry.js';
import {
  boxOfPoints,
  boxPad,
  planeBox,
  pointInRing,
  type PlaneBox,
  type Ring,
} from '../engine/geometry/polygon.js';
import { distanceToSegment, segment } from '../engine/geometry/segment.js';
import { distance, vec2, type Vec2 } from '../engine/geometry/vector.js';
import { PackedRTree } from '../engine/spatial/rtree.js';
import type { Viewport } from '../engine/viewport/camera.js';

/** A feature, where it sits on screen, and the box the index holds for it. */
export interface IndexedFeature {
  readonly feature: Feature;
  /** Its position in the array it was indexed from, which is painting order. */
  readonly order: number;
  readonly box: PlaneBox;
}

/**
 * Screen boxes for a set of features, in an index that can be asked what is near
 * a pixel.
 *
 * Built against one viewport and thrown away when the camera moves. That sounds
 * wasteful and is not: packing the tree is one sort of the boxes, whereas
 * keeping an index in ground coordinates would mean unprojecting the query and
 * carrying a second, differently-shaped notion of "near" for every zoom.
 */
export interface FeatureIndex {
  readonly entries: readonly IndexedFeature[];
  readonly tree: PackedRTree;
}

export interface PickOptions {
  /** How far from a mark a pointer may be and still catch it, in pixels. */
  readonly tolerance?: number;
  /** How many hits to return. Default one. */
  readonly limit?: number;
}

/** A hit, and how far the pointer was from it. */
export interface Pick {
  readonly feature: Feature;
  readonly order: number;
  readonly distance: number;
}

/** A finger is not a pixel. Ten is about what a fingertip covers. */
export const DEFAULT_PICK_TOLERANCE_PX = 10;

function screenOf(viewport: Viewport, at: Position): Vec2 {
  const point = viewport.project(latLng(at[0] as number, at[1] as number));
  return vec2(point.x, point.y);
}

function ringsOf(value: Geometry): readonly (readonly (readonly Position[])[])[] {
  if (value.type === 'Polygon') return [value.coordinates as readonly (readonly Position[])[]];
  if (value.type === 'MultiPolygon') {
    return value.coordinates as readonly (readonly (readonly Position[])[])[];
  }
  return [];
}

function linesOf(value: Geometry): readonly (readonly Position[])[] {
  if (value.type === 'LineString') return [value.coordinates as readonly Position[]];
  if (value.type === 'MultiLineString')
    return value.coordinates as readonly (readonly Position[])[];
  return [];
}

function pointsOf(value: Geometry): readonly Position[] {
  if (value.type === 'Point') return [value.coordinates as Position];
  if (value.type === 'MultiPoint') return value.coordinates as readonly Position[];
  return [];
}

/** Every position a geometry carries, so its extent can be taken. */
function allPositions(value: Geometry): readonly Position[] {
  const out: Position[] = [...pointsOf(value)];
  for (const line of linesOf(value)) out.push(...line);
  for (const shape of ringsOf(value)) for (const ring of shape) out.push(...ring);
  return out;
}

/** The distance from a pixel to the nearest part of a polyline. */
export function distanceToPath(path: readonly Vec2[], point: Vec2): number {
  if (path.length === 0) return Infinity;
  if (path.length === 1) return distance(path[0] as Vec2, point);
  let best = Infinity;
  for (let i = 0; i + 1 < path.length; i += 1) {
    const gap = distanceToSegment(segment(path[i] as Vec2, path[i + 1] as Vec2), point);
    if (gap < best) best = gap;
  }
  return best;
}

/**
 * The distance from a pixel to a polygon: zero anywhere inside it.
 *
 * A hole is a miss even though it lies within the outer ring, and the pointer
 * then falls back to the distance to the nearest edge — the hole's edge, if it
 * is the nearest — so a click just inside a hole still catches the shape it is
 * a hole in when it is within the tolerance.
 */
export function distanceToShape(shape: readonly Ring[], point: Vec2): number {
  const [outer, ...holes] = shape;
  if (outer === undefined) return Infinity;
  let inside = pointInRing(outer, point);
  if (inside) {
    for (const hole of holes) {
      if (pointInRing(hole, point)) {
        inside = false;
        break;
      }
    }
  }
  if (inside) return 0;
  let best = Infinity;
  for (const ring of shape) {
    const gap = distanceToPath([...ring, ring[0] as Vec2], point);
    if (gap < best) best = gap;
  }
  return best;
}

/** How far a pixel is from a feature as it is currently drawn, in pixels. */
export function distanceToFeature(viewport: Viewport, feature: Feature, point: Vec2): number {
  const value = feature.geometry;
  if (value === null) return Infinity;
  let best = Infinity;
  for (const at of pointsOf(value)) {
    const gap = distance(screenOf(viewport, at), point);
    if (gap < best) best = gap;
  }
  for (const line of linesOf(value)) {
    const gap = distanceToPath(
      line.map((at) => screenOf(viewport, at)),
      point,
    );
    if (gap < best) best = gap;
  }
  for (const shape of ringsOf(value)) {
    const gap = distanceToShape(
      shape.map((ring) => ring.map((at) => screenOf(viewport, at))),
      point,
    );
    if (gap < best) best = gap;
  }
  return best;
}

/**
 * Index a set of features for the viewport they are drawn in.
 *
 * A feature with nothing to draw takes no box in the tree, so an entry's own
 * index is not its index in the array the caller gave — which is why each entry
 * records that separately. A tree built over a filtered array numbers its boxes
 * from zero again, and an off-by-a-few mapping back to the caller's array
 * returns the wrong feature for every click without ever raising.
 */
export function indexFeatures(features: readonly Feature[], viewport: Viewport): FeatureIndex {
  const entries: IndexedFeature[] = [];
  const boxes: PlaneBox[] = [];
  for (const [order, feature] of features.entries()) {
    const positions = feature.geometry === null ? [] : allPositions(feature.geometry);
    if (positions.length === 0) continue;
    const box = boxOfPoints(positions.map((at) => screenOf(viewport, at)));
    entries.push({ feature, order, box });
    boxes.push(box);
  }
  return { entries, tree: new PackedRTree(boxes) };
}

/**
 * What is under a pixel, nearest first.
 *
 * Among hits at the same distance — which is every hit inside a polygon, since
 * those are all at zero — the one drawn last wins, because that is the one the
 * reader can actually see. Sorting by input order instead would return whatever
 * is at the bottom of the pile.
 */
export function pickAt(
  index: FeatureIndex,
  viewport: Viewport,
  point: Vec2,
  options: PickOptions = {},
): readonly Pick[] {
  const tolerance = options.tolerance ?? DEFAULT_PICK_TOLERANCE_PX;
  const limit = options.limit ?? 1;
  require_(
    Number.isFinite(tolerance) && tolerance >= 0,
    'MALFORMED_INPUT',
    'a pick tolerance is a non-negative number of pixels',
    { tolerance },
  );
  require_(
    Number.isInteger(limit) && limit >= 1,
    'MALFORMED_INPUT',
    'a pick returns at least one hit',
    { limit },
  );
  const query = boxPad(planeBox(point.x, point.y, point.x, point.y), tolerance);
  const hits: Pick[] = [];
  for (const candidate of index.tree.search(query)) {
    const entry = index.entries[candidate];
    if (entry === undefined) continue;
    const gap = distanceToFeature(viewport, entry.feature, point);
    if (gap > tolerance) continue;
    hits.push({ feature: entry.feature, order: entry.order, distance: gap });
  }
  hits.sort((a, b) => a.distance - b.distance || b.order - a.order);
  return hits.slice(0, limit);
}

/** The single topmost hit, or nothing. */
export function pickOne(
  index: FeatureIndex,
  viewport: Viewport,
  point: Vec2,
  options: PickOptions = {},
): Pick | null {
  return pickAt(index, viewport, point, { ...options, limit: 1 })[0] ?? null;
}

/** How many boxes the index had to look at for a query, as a measure of its worth. */
export function candidateCount(
  index: FeatureIndex,
  point: Vec2,
  tolerance = DEFAULT_PICK_TOLERANCE_PX,
): number {
  const query = boxPad(planeBox(point.x, point.y, point.x, point.y), tolerance);
  return index.tree.search(query).length;
}
