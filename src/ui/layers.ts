import { require_ } from '../engine/core/errors.js';
import type { Expression } from '../engine/style/expression.js';
import type { Layer, LayerKind } from '../engine/style/layer.js';

/** Which layers the reader has turned off, and how far they have faded the rest. */
export interface LayerState {
  readonly hidden: readonly string[];
  readonly faded: Readonly<Record<string, number>>;
}

export const ALL_SHOWN: LayerState = Object.freeze({
  hidden: Object.freeze([]) as readonly string[],
  faded: Object.freeze({}),
});

/** The opacity property each layer kind carries. */
export function opacityPropertyFor(kind: LayerKind): string {
  switch (kind) {
    case 'fill':
      return 'fill-opacity';
    case 'line':
      return 'line-opacity';
    case 'circle':
      return 'circle-opacity';
    case 'symbol':
      return 'text-opacity';
  }
}

export function isHidden(state: LayerState, id: string): boolean {
  return state.hidden.includes(id);
}

export function hideLayer(state: LayerState, id: string): LayerState {
  return isHidden(state, id) ? state : { ...state, hidden: [...state.hidden, id] };
}

export function showLayer(state: LayerState, id: string): LayerState {
  return { ...state, hidden: state.hidden.filter((held) => held !== id) };
}

export function toggleLayer(state: LayerState, id: string): LayerState {
  return isHidden(state, id) ? showLayer(state, id) : hideLayer(state, id);
}

/** How far a layer has been faded, one being untouched. */
export function fadeOf(state: LayerState, id: string): number {
  const value = state.faded[id];
  return typeof value === 'number' && Number.isFinite(value) ? value : 1;
}

export function fadeLayer(state: LayerState, id: string, amount: number): LayerState {
  require_(
    Number.isFinite(amount) && amount >= 0 && amount <= 1,
    'MALFORMED_INPUT',
    'a fade runs from nothing to fully opaque',
    { id, amount },
  );
  return { ...state, faded: { ...state.faded, [id]: amount } };
}

/**
 * A style with the reader's choices folded into it.
 *
 * A hidden layer is dropped rather than given an opacity of zero. The two look
 * the same and are not: a layer at zero opacity is still styled, still clipped
 * and still sorted for every feature it matches, so hiding the heaviest layer
 * on the map would make no difference to the work of drawing a frame.
 *
 * A fade multiplies whatever the layer already said rather than replacing it, so
 * a style that varies its own opacity with the zoom keeps doing so, at half
 * strength.
 */
export function applyLayerState(layers: readonly Layer[], state: LayerState): readonly Layer[] {
  const out: Layer[] = [];
  for (const layer of layers) {
    if (isHidden(state, layer.id)) continue;
    const fade = fadeOf(state, layer.id);
    if (fade >= 1) {
      out.push(layer);
      continue;
    }
    const name = opacityPropertyFor(layer.kind);
    const existing: Expression = layer.properties?.[name] ?? 1;
    out.push({
      ...layer,
      properties: { ...(layer.properties ?? {}), [name]: ['*', existing, fade] },
    });
  }
  return out;
}

/** Every layer id in a style, in the order the style gives them. */
export function layerIds(layers: readonly Layer[]): readonly string[] {
  return layers.map((layer) => layer.id);
}

/** How many layers of a style are currently drawn. */
export function shownCount(layers: readonly Layer[], state: LayerState): number {
  return layers.reduce((total, layer) => (isHidden(state, layer.id) ? total : total + 1), 0);
}
