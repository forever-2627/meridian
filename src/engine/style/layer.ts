import { require_ } from '../core/errors.js';
import { BLACK, TRANSPARENT, isColour, parseColour, type Colour } from './colour.js';
import { checkExpression, evaluate, type Expression, type StyleContext } from './expression.js';

/** What a layer draws. */
export type LayerKind = 'fill' | 'line' | 'symbol' | 'circle';

export const LAYER_KINDS: readonly LayerKind[] = Object.freeze([
  'fill',
  'line',
  'symbol',
  'circle',
]);

/** A styling rule: which features it applies to, and what it sets on them. */
export interface Layer {
  readonly id: string;
  readonly kind: LayerKind;
  readonly source: string;
  /** Geometry types this layer applies to. Empty means all of them. */
  readonly appliesTo?: readonly string[];
  /** Zoom range the layer is drawn over. Inclusive below, exclusive above. */
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly filter?: Expression;
  readonly properties?: Readonly<Record<string, Expression>>;
}

/**
 * Everything a layer kind sets, and what it sets when nothing says otherwise.
 *
 * Every kind's full set is listed rather than a shared base being extended,
 * because a resolved style has to be complete and a reader has to be able to see
 * what a kind actually carries without following an inheritance chain.
 */
const DEFAULTS: Readonly<Record<LayerKind, Readonly<Record<string, unknown>>>> = Object.freeze({
  fill: Object.freeze({
    'fill-colour': BLACK,
    'fill-opacity': 1,
    'fill-outline-colour': TRANSPARENT,
    'fill-sort-key': 0,
  }),
  line: Object.freeze({
    'line-colour': BLACK,
    'line-opacity': 1,
    'line-width': 1,
    'line-offset': 0,
    'line-cap': 'butt',
    'line-join': 'miter',
    'line-sort-key': 0,
  }),
  symbol: Object.freeze({
    'text-colour': BLACK,
    'text-opacity': 1,
    'text-size': 12,
    'text-anchor': 'centre',
    'text-field': '',
    'text-padding': 2,
    'symbol-sort-key': 0,
    'symbol-priority': 0,
  }),
  circle: Object.freeze({
    'circle-colour': BLACK,
    'circle-opacity': 1,
    'circle-radius': 4,
    'circle-stroke-colour': TRANSPARENT,
    'circle-stroke-width': 0,
    'circle-sort-key': 0,
  }),
});

/** The properties a layer kind carries, with the value each takes by default. */
export function defaultsFor(kind: LayerKind): Readonly<Record<string, unknown>> {
  const defaults = DEFAULTS[kind];
  require_(defaults !== undefined, 'MALFORMED_INPUT', 'unknown layer kind', { kind });
  return defaults;
}

/** Check a layer as far as it can be checked without a feature. */
export function checkLayer(layer: Layer): void {
  require_(
    typeof layer.id === 'string' && layer.id.length > 0,
    'MALFORMED_INPUT',
    'a layer needs an id',
    { id: layer.id },
  );
  require_(
    (LAYER_KINDS as readonly string[]).includes(layer.kind),
    'MALFORMED_INPUT',
    'unknown layer kind',
    { kind: layer.kind },
  );
  require_(
    typeof layer.source === 'string' && layer.source.length > 0,
    'MALFORMED_INPUT',
    'a layer needs a source',
    { source: layer.source },
  );
  const { minZoom, maxZoom } = layer;
  if (minZoom !== undefined) {
    require_(Number.isFinite(minZoom), 'INVALID_ZOOM', 'a minimum zoom must be finite', {
      minZoom,
    });
  }
  if (maxZoom !== undefined) {
    require_(Number.isFinite(maxZoom), 'INVALID_ZOOM', 'a maximum zoom must be finite', {
      maxZoom,
    });
  }
  if (minZoom !== undefined && maxZoom !== undefined) {
    require_(minZoom < maxZoom, 'INVALID_ZOOM', 'a layer needs a zoom range with room in it', {
      minZoom,
      maxZoom,
    });
  }
  if (layer.filter !== undefined) checkExpression(layer.filter);
  const known = defaultsFor(layer.kind);
  for (const [name, value] of Object.entries(layer.properties ?? {})) {
    require_(Object.hasOwn(known, name), 'MALFORMED_INPUT', 'this kind has no such property', {
      kind: layer.kind,
      name,
    });
    checkExpression(value);
  }
}

/**
 * Whether a layer applies to a feature at a zoom.
 *
 * The zoom range is inclusive below and exclusive above, matching how tile
 * pyramids are cut everywhere else here: a layer from 8 to 12 and one from 12 to
 * 16 hand over exactly once, at 12, rather than both drawing there.
 */
export function layerApplies(layer: Layer, context: StyleContext): boolean {
  if (layer.minZoom !== undefined && context.zoom < layer.minZoom) return false;
  if (layer.maxZoom !== undefined && context.zoom >= layer.maxZoom) return false;
  if (layer.appliesTo !== undefined && layer.appliesTo.length > 0) {
    if (!layer.appliesTo.includes(context.geometryType)) return false;
  }
  if (layer.filter === undefined) return true;
  return evaluate(layer.filter, context) === true;
}

/**
 * Resolve one property, falling back to the kind's default.
 *
 * A property that is absent takes its documented default rather than being left
 * undefined, so every resolved style is complete and nothing downstream has to
 * carry a second set of defaults of its own.
 */
export function resolveProperty(layer: Layer, name: string, context: StyleContext): unknown {
  const defaults = defaultsFor(layer.kind);
  require_(Object.hasOwn(defaults, name), 'MALFORMED_INPUT', 'this kind has no such property', {
    kind: layer.kind,
    name,
  });
  const expression = layer.properties?.[name];
  if (expression === undefined) return defaults[name];
  const value = evaluate(expression, context);
  // A colour written as a string in the style becomes a colour here, so that a
  // consumer never has to ask which of the two forms it has been handed.
  if (name.endsWith('-colour') && typeof value === 'string') return parseColour(value);
  return value;
}

/** Every property of a layer, resolved against a feature. */
export function resolveLayer(
  layer: Layer,
  context: StyleContext,
): Readonly<Record<string, unknown>> {
  const resolved: Record<string, unknown> = {};
  for (const name of Object.keys(defaultsFor(layer.kind))) {
    resolved[name] = resolveProperty(layer, name, context);
  }
  return Object.freeze(resolved);
}

/** A layer together with what it resolved to for one feature. */
export interface StyledFeature {
  readonly layer: string;
  readonly kind: LayerKind;
  readonly properties: Readonly<Record<string, unknown>>;
}

/**
 * The first layer that applies to a feature, resolved.
 *
 * First rather than all of them: layers are given in order and the order is the
 * rule, so a general layer placed after a specific one is a fallback and not a
 * second coat of paint.
 */
export function styleFeature(
  layers: readonly Layer[],
  context: StyleContext,
): StyledFeature | null {
  for (const layer of layers) {
    if (!layerApplies(layer, context)) continue;
    return {
      layer: layer.id,
      kind: layer.kind,
      properties: resolveLayer(layer, context),
    };
  }
  return null;
}

/** Every layer that applies to a feature, in the order they were given. */
export function styleFeatureAll(
  layers: readonly Layer[],
  context: StyleContext,
): readonly StyledFeature[] {
  return layers
    .filter((layer) => layerApplies(layer, context))
    .map((layer) => ({
      layer: layer.id,
      kind: layer.kind,
      properties: resolveLayer(layer, context),
    }));
}

/**
 * The order features should be drawn in, by sort key then by input order.
 *
 * A stable sort matters more than a fast one: two features with the same key
 * must come out in the same order on every frame, or the map flickers where
 * they overlap.
 */
export function sortKeyOf(styled: StyledFeature): number {
  for (const name of Object.keys(styled.properties)) {
    if (name.endsWith('-sort-key')) {
      const value = styled.properties[name];
      if (typeof value === 'number') return value;
    }
  }
  return 0;
}

export function orderForDrawing(styled: readonly StyledFeature[]): readonly StyledFeature[] {
  return [...styled]
    .map((feature, index) => ({ feature, index }))
    .sort((a, b) => sortKeyOf(a.feature) - sortKeyOf(b.feature) || a.index - b.index)
    .map((entry) => entry.feature);
}

/** A colour property, read back as a colour whatever form it was written in. */
export function colourOf(
  properties: Readonly<Record<string, unknown>>,
  name: string,
): Colour | null {
  const value = properties[name];
  if (isColour(value)) return value;
  if (typeof value === 'string') return parseColour(value);
  return null;
}

/** The zooms a layer is drawn over, as a half-open range. */
export function zoomRangeOf(layer: Layer): readonly [number, number] {
  return [layer.minZoom ?? -Infinity, layer.maxZoom ?? Infinity];
}

/** Whether two layers can ever draw the same feature at the same zoom. */
export function layersOverlap(a: Layer, b: Layer): boolean {
  if (a.source !== b.source) return false;
  const [aMin, aMax] = zoomRangeOf(a);
  const [bMin, bMax] = zoomRangeOf(b);
  if (aMin >= bMax || bMin >= aMax) return false;
  const aTypes = a.appliesTo ?? [];
  const bTypes = b.appliesTo ?? [];
  if (aTypes.length === 0 || bTypes.length === 0) return true;
  return aTypes.some((type) => bTypes.includes(type));
}
