import { require_ } from '../../engine/core/errors.js';
import { latLng } from '../../engine/geodesy/types.js';
import type { Feature, Geometry, Position } from '../../engine/format/geometry.js';
import { clipPolylineToBox, clipRingToBox } from '../../engine/geometry/clip.js';
import {
  boxesIntersect,
  boxOfPoints,
  boxPad,
  ensureWinding,
  planeBox,
  type PlaneBox,
  type Ring,
} from '../../engine/geometry/polygon.js';
import { simplifyDouglasPeucker, simplifyRing } from '../../engine/geometry/simplify.js';
import { vec2, type Vec2 } from '../../engine/geometry/vector.js';
import { BLACK, type Colour } from '../../engine/style/colour.js';
import {
  colourOf,
  sortKeyOf,
  styleFeatureAll,
  type Layer,
  type StyledFeature,
} from '../../engine/style/layer.js';
import type { Viewport } from '../../engine/viewport/camera.js';

/** Where the named point of a label sits. */
export type TextAnchor = 'centre' | 'left' | 'right' | 'top' | 'bottom';

const ANCHORS: readonly string[] = ['centre', 'left', 'right', 'top', 'bottom'];

interface DrawBase {
  readonly layer: string;
  readonly colour: Colour;
  readonly opacity: number;
}

/** A polygon: its outer ring clockwise, its holes anticlockwise. */
export interface FillDraw extends DrawBase {
  readonly kind: 'fill';
  readonly rings: readonly Ring[];
  readonly outline: Colour | null;
}

export interface LineDraw extends DrawBase {
  readonly kind: 'line';
  readonly path: readonly Vec2[];
  readonly width: number;
  readonly cap: string;
  readonly join: string;
}

export interface CircleDraw extends DrawBase {
  readonly kind: 'circle';
  readonly at: Vec2;
  readonly radius: number;
  readonly stroke: Colour | null;
  readonly strokeWidth: number;
}

export interface TextDraw extends DrawBase {
  readonly kind: 'text';
  readonly at: Vec2;
  readonly text: string;
  readonly size: number;
  readonly anchor: TextAnchor;
}

export type Draw = FillDraw | LineDraw | CircleDraw | TextDraw;

/**
 * One frame's worth of marks, in screen pixels and in painting order.
 *
 * Nothing here refers to a feature, an expression or a position on the ground.
 * Everything has been resolved and projected, which is what lets the same scene
 * be painted twice without the styling being redone — and what lets the whole of
 * this file be tested without a browser.
 */
export interface Scene {
  readonly width: number;
  readonly height: number;
  readonly draws: readonly Draw[];
  /** Features that fell entirely outside the surface and its bleed. */
  readonly skipped: number;
}

export interface SceneOptions {
  /** How far a projected path may stray from its true shape, in pixels. */
  readonly tolerance?: number;
}

/** Below a quarter of a pixel nothing on any display moves. */
export const DEFAULT_TOLERANCE_PX = 0.25;

function numberOf(properties: Readonly<Record<string, unknown>>, name: string): number {
  const value = properties[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function stringOf(properties: Readonly<Record<string, unknown>>, name: string): string {
  const value = properties[name];
  return typeof value === 'string' ? value : '';
}

function opacityOf(properties: Readonly<Record<string, unknown>>, name: string): number {
  const value = properties[name];
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0, value));
}

/** A colour that is fully transparent draws nothing, so it is treated as absent. */
function visibleColour(properties: Readonly<Record<string, unknown>>, name: string): Colour | null {
  const value = colourOf(properties, name);
  return value === null || value.a <= 0 ? null : value;
}

function anchorOf(properties: Readonly<Record<string, unknown>>): TextAnchor {
  const value = stringOf(properties, 'text-anchor');
  return ANCHORS.includes(value) ? (value as TextAnchor) : 'centre';
}

/**
 * How far past its own geometry a styled feature can draw.
 *
 * Clipping to the surface itself would cut off exactly this much, and the loss
 * reads as a seam running down the side of the map rather than as a clipping
 * bug.
 */
export function bleedOf(styled: StyledFeature): number {
  switch (styled.kind) {
    case 'fill':
      return 1;
    case 'line':
      return numberOf(styled.properties, 'line-width') / 2 + 1;
    case 'circle':
      return (
        numberOf(styled.properties, 'circle-radius') +
        numberOf(styled.properties, 'circle-stroke-width')
      );
    case 'symbol':
      return numberOf(styled.properties, 'text-size') + numberOf(styled.properties, 'text-padding');
  }
}

/** The screen point a projected position lands on. */
function toScreen(viewport: Viewport, at: Position): Vec2 {
  const point = viewport.project(latLng(at[0] as number, at[1] as number));
  return vec2(point.x, point.y);
}

function screenPath(viewport: Viewport, positions: readonly Position[]): Vec2[] {
  return positions.map((at) => toScreen(viewport, at));
}

/** Every ring of a geometry, whatever shape of polygon it is. */
function ringsOf(value: Geometry): readonly (readonly Position[])[] {
  if (value.type === 'Polygon') return value.coordinates as readonly (readonly Position[])[];
  if (value.type === 'MultiPolygon') {
    const out: (readonly Position[])[] = [];
    for (const part of value.coordinates as readonly (readonly (readonly Position[])[])[]) {
      out.push(...part);
    }
    return out;
  }
  return [];
}

/** Every path of a geometry, treating a polygon's rings as closed paths. */
function pathsOf(value: Geometry): readonly (readonly Position[])[] {
  switch (value.type) {
    case 'LineString':
      return [value.coordinates as readonly Position[]];
    case 'MultiLineString':
      return value.coordinates as readonly (readonly Position[])[];
    case 'Polygon':
    case 'MultiPolygon':
      return ringsOf(value);
    default:
      return [];
  }
}

/** Every point of a geometry, for the kinds that draw one mark per position. */
function pointsOf(value: Geometry): readonly Position[] {
  if (value.type === 'Point') return [value.coordinates as Position];
  if (value.type === 'MultiPoint') return value.coordinates as readonly Position[];
  return [];
}

function fillDraws(
  viewport: Viewport,
  styled: StyledFeature,
  value: Geometry,
  box: PlaneBox,
  tolerance: number,
): FillDraw[] {
  const colour = visibleColour(styled.properties, 'fill-colour');
  if (colour === null) return [];
  const draws: FillDraw[] = [];
  const shapes: readonly (readonly (readonly Position[])[])[] =
    value.type === 'MultiPolygon'
      ? (value.coordinates as readonly (readonly (readonly Position[])[])[])
      : value.type === 'Polygon'
        ? [value.coordinates as readonly (readonly Position[])[]]
        : [];
  for (const shape of shapes) {
    const rings: Ring[] = [];
    for (const [index, ring] of shape.entries()) {
      const projected = simplifyRing(screenPath(viewport, ring), tolerance);
      const clipped = clipRingToBox(projected, box);
      if (clipped.length < 3) continue;
      // The outer ring clockwise and every hole against it: the non-zero rule
      // reads the direction, and two rings wound the same way fill solid.
      rings.push(ensureWinding(clipped, index === 0));
    }
    if (rings.length === 0) continue;
    draws.push({
      kind: 'fill',
      layer: styled.layer,
      rings,
      colour,
      opacity: opacityOf(styled.properties, 'fill-opacity'),
      outline: visibleColour(styled.properties, 'fill-outline-colour'),
    });
  }
  return draws;
}

function lineDraws(
  viewport: Viewport,
  styled: StyledFeature,
  value: Geometry,
  box: PlaneBox,
  tolerance: number,
): LineDraw[] {
  const colour = visibleColour(styled.properties, 'line-colour');
  const width = numberOf(styled.properties, 'line-width');
  if (colour === null || width <= 0) return [];
  const draws: LineDraw[] = [];
  for (const path of pathsOf(value)) {
    const projected = simplifyDouglasPeucker(screenPath(viewport, path), tolerance);
    for (const piece of clipPolylineToBox(projected, box)) {
      if (piece.length < 2) continue;
      draws.push({
        kind: 'line',
        layer: styled.layer,
        path: piece,
        colour,
        opacity: opacityOf(styled.properties, 'line-opacity'),
        width,
        cap: stringOf(styled.properties, 'line-cap'),
        join: stringOf(styled.properties, 'line-join'),
      });
    }
  }
  return draws;
}

function circleDraws(
  viewport: Viewport,
  styled: StyledFeature,
  value: Geometry,
  box: PlaneBox,
): CircleDraw[] {
  const colour = visibleColour(styled.properties, 'circle-colour');
  const radius = numberOf(styled.properties, 'circle-radius');
  if (colour === null || radius <= 0) return [];
  const draws: CircleDraw[] = [];
  for (const at of pointsOf(value)) {
    const point = toScreen(viewport, at);
    if (point.x < box.minX || point.x > box.maxX || point.y < box.minY || point.y > box.maxY) {
      continue;
    }
    draws.push({
      kind: 'circle',
      layer: styled.layer,
      at: point,
      radius,
      colour,
      opacity: opacityOf(styled.properties, 'circle-opacity'),
      stroke: visibleColour(styled.properties, 'circle-stroke-colour'),
      strokeWidth: numberOf(styled.properties, 'circle-stroke-width'),
    });
  }
  return draws;
}

function textDraws(
  viewport: Viewport,
  styled: StyledFeature,
  value: Geometry,
  box: PlaneBox,
): TextDraw[] {
  const text = stringOf(styled.properties, 'text-field');
  // An empty label is not a faint draw, it is no draw: a placement engine handed
  // one reserves room for a mark nobody will ever see.
  if (text.length === 0) return [];
  const colour = visibleColour(styled.properties, 'text-colour') ?? BLACK;
  const draws: TextDraw[] = [];
  for (const at of pointsOf(value)) {
    const point = toScreen(viewport, at);
    if (point.x < box.minX || point.x > box.maxX || point.y < box.minY || point.y > box.maxY) {
      continue;
    }
    draws.push({
      kind: 'text',
      layer: styled.layer,
      at: point,
      text,
      colour,
      opacity: opacityOf(styled.properties, 'text-opacity'),
      size: numberOf(styled.properties, 'text-size'),
      anchor: anchorOf(styled.properties),
    });
  }
  return draws;
}

function drawsFor(
  viewport: Viewport,
  styled: StyledFeature,
  value: Geometry,
  tolerance: number,
): readonly Draw[] {
  const box = boxPad(planeBox(0, 0, viewport.width, viewport.height), bleedOf(styled));
  switch (styled.kind) {
    case 'fill':
      return fillDraws(viewport, styled, value, box, tolerance);
    case 'line':
      return lineDraws(viewport, styled, value, box, tolerance);
    case 'circle':
      return circleDraws(viewport, styled, value, box);
    case 'symbol':
      return textDraws(viewport, styled, value, box);
  }
}

/**
 * Build a frame from features, a style and a camera.
 *
 * Features whose projected extent misses the surface entirely are counted rather
 * than drawn, and the count comes back on the scene: it is the cheap measure of
 * whether an index would earn its keep, and unlike a timing it is the same
 * number on every machine.
 */
export function buildScene(
  features: readonly Feature[],
  layers: readonly Layer[],
  viewport: Viewport,
  options: SceneOptions = {},
): Scene {
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE_PX;
  require_(
    Number.isFinite(tolerance) && tolerance >= 0,
    'MALFORMED_INPUT',
    'a simplification tolerance is a non-negative number of pixels',
    { tolerance },
  );

  const ordered: { styled: StyledFeature; geometry: Geometry }[] = [];
  let skipped = 0;
  for (const feature of features) {
    const value = feature.geometry;
    if (value === null) continue;
    const styles = styleFeatureAll(layers, {
      properties: feature.properties,
      zoom: viewport.zoom,
      geometryType: value.type,
    });
    if (styles.length === 0) continue;
    const widest = Math.max(...styles.map(bleedOf));
    const surface = boxPad(planeBox(0, 0, viewport.width, viewport.height), widest);
    const points = screenPath(viewport, positionsFor(value));
    if (points.length === 0) continue;
    if (!boxesIntersect(surface, boxOfPoints(points))) {
      skipped += 1;
      continue;
    }
    for (const styled of styles) ordered.push({ styled, geometry: value });
  }

  // Sorted here rather than by handing the styles to `orderForDrawing`, because
  // the geometry has to travel with the style: two features can resolve to
  // identical style values, and a sorted list of styles alone cannot say which
  // shape each one belongs to.
  const draws: Draw[] = [];
  const painting = ordered
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => sortKeyOf(a.entry.styled) - sortKeyOf(b.entry.styled) || a.index - b.index);
  for (const { entry } of painting) {
    draws.push(...drawsFor(viewport, entry.styled, entry.geometry, tolerance));
  }

  return { width: viewport.width, height: viewport.height, draws, skipped };
}

/** Every position a geometry carries, flattened, for the extent test. */
function positionsFor(value: Geometry): readonly Position[] {
  const out: Position[] = [];
  out.push(...pointsOf(value));
  for (const path of pathsOf(value)) out.push(...path);
  return out;
}

/** How many draws in a scene came from one layer. */
export function drawsFromLayer(scene: Scene, layer: string): number {
  return scene.draws.reduce((total, draw) => (draw.layer === layer ? total + 1 : total), 0);
}

/** The layers a scene draws anything for, in painting order and without repeats. */
export function layersInScene(scene: Scene): readonly string[] {
  const seen: string[] = [];
  for (const draw of scene.draws) {
    if (!seen.includes(draw.layer)) seen.push(draw.layer);
  }
  return seen;
}
