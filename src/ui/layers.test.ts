import { describe, expect, it } from 'vitest';
import { evaluate } from '../engine/style/expression.js';
import { checkLayer, resolveProperty, type Layer } from '../engine/style/layer.js';
import {
  ALL_SHOWN,
  applyLayerState,
  fadeLayer,
  fadeOf,
  hideLayer,
  isHidden,
  layerIds,
  opacityPropertyFor,
  showLayer,
  shownCount,
  toggleLayer,
} from './layers.js';

const LAYERS: readonly Layer[] = [
  { id: 'water', kind: 'fill', source: 's', properties: { 'fill-colour': '#0000ff' } },
  { id: 'roads', kind: 'line', source: 's', properties: { 'line-opacity': 0.8 } },
  { id: 'dots', kind: 'circle', source: 's' },
  { id: 'names', kind: 'symbol', source: 's', properties: { 'text-field': 'x' } },
];

const CONTEXT = { properties: {}, zoom: 10, geometryType: 'Point' };

describe('layer visibility', () => {
  it('starts with everything shown', () => {
    expect(shownCount(LAYERS, ALL_SHOWN)).toBe(LAYERS.length);
    for (const layer of LAYERS) expect(isHidden(ALL_SHOWN, layer.id)).toBe(false);
  });

  it('hides and shows one layer without touching the others', () => {
    const hidden = hideLayer(ALL_SHOWN, 'roads');
    expect(isHidden(hidden, 'roads')).toBe(true);
    expect(isHidden(hidden, 'water')).toBe(false);
    expect(isHidden(showLayer(hidden, 'roads'), 'roads')).toBe(false);
  });

  it('hiding twice is hiding once', () => {
    const once = hideLayer(ALL_SHOWN, 'roads');
    expect(hideLayer(once, 'roads').hidden).toEqual(['roads']);
  });

  it('showing something already shown changes nothing', () => {
    expect(showLayer(ALL_SHOWN, 'roads').hidden).toEqual([]);
  });

  it('toggles back to where it started', () => {
    const there = toggleLayer(ALL_SHOWN, 'dots');
    expect(isHidden(there, 'dots')).toBe(true);
    expect(isHidden(toggleLayer(there, 'dots'), 'dots')).toBe(false);
  });

  it('leaves the state it was given alone', () => {
    const before = ALL_SHOWN;
    hideLayer(before, 'roads');
    expect(before.hidden).toEqual([]);
  });
});

describe('fading', () => {
  it('is fully opaque until it is set', () => {
    expect(fadeOf(ALL_SHOWN, 'roads')).toBe(1);
  });

  it('remembers what it was set to', () => {
    expect(fadeOf(fadeLayer(ALL_SHOWN, 'roads', 0.25), 'roads')).toBe(0.25);
  });

  it('refuses a fade outside the unit range', () => {
    expect(() => fadeLayer(ALL_SHOWN, 'roads', 1.5)).toThrow(/fade/);
    expect(() => fadeLayer(ALL_SHOWN, 'roads', -0.1)).toThrow(/fade/);
  });
});

describe('opacityPropertyFor', () => {
  it('names a property the kind actually carries', () => {
    for (const layer of LAYERS) {
      const name = opacityPropertyFor(layer.kind);
      expect(() => resolveProperty(layer, name, CONTEXT)).not.toThrow();
    }
  });
});

describe('applyLayerState', () => {
  it('passes an untouched style straight through', () => {
    expect(applyLayerState(LAYERS, ALL_SHOWN)).toEqual(LAYERS);
  });

  it('drops a hidden layer rather than making it invisible', () => {
    const applied = applyLayerState(LAYERS, hideLayer(ALL_SHOWN, 'roads'));
    expect(layerIds(applied)).toEqual(['water', 'dots', 'names']);
  });

  it('keeps the style in its painting order', () => {
    const applied = applyLayerState(LAYERS, fadeLayer(ALL_SHOWN, 'dots', 0.5));
    expect(layerIds(applied)).toEqual(layerIds(LAYERS));
  });

  it('multiplies a fade into whatever the layer already said', () => {
    const applied = applyLayerState(LAYERS, fadeLayer(ALL_SHOWN, 'roads', 0.5));
    const roads = applied.find((layer) => layer.id === 'roads') as Layer;
    expect(resolveProperty(roads, 'line-opacity', CONTEXT)).toBeCloseTo(0.4, 12);
  });

  it('falls back to fully opaque where the layer said nothing', () => {
    const applied = applyLayerState(LAYERS, fadeLayer(ALL_SHOWN, 'dots', 0.25));
    const dots = applied.find((layer) => layer.id === 'dots') as Layer;
    expect(resolveProperty(dots, 'circle-opacity', CONTEXT)).toBeCloseTo(0.25, 12);
  });

  it('keeps a zoom-varying opacity varying', () => {
    const varying: Layer = {
      id: 'fade-in',
      kind: 'fill',
      source: 's',
      properties: { 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0, 12, 1] },
    };
    const applied = applyLayerState([varying], fadeLayer(ALL_SHOWN, 'fade-in', 0.5));
    const layer = applied[0] as Layer;
    expect(resolveProperty(layer, 'fill-opacity', { ...CONTEXT, zoom: 8 })).toBeCloseTo(0, 12);
    expect(resolveProperty(layer, 'fill-opacity', { ...CONTEXT, zoom: 12 })).toBeCloseTo(0.5, 12);
    expect(resolveProperty(layer, 'fill-opacity', { ...CONTEXT, zoom: 10 })).toBeCloseTo(0.25, 12);
  });

  it('produces layers the style package still accepts', () => {
    const state = fadeLayer(hideLayer(ALL_SHOWN, 'water'), 'names', 0.6);
    for (const layer of applyLayerState(LAYERS, state)) {
      expect(() => checkLayer(layer)).not.toThrow();
    }
  });

  it('leaves a fade of one alone rather than wrapping it in arithmetic', () => {
    const applied = applyLayerState(LAYERS, fadeLayer(ALL_SHOWN, 'roads', 1));
    expect(applied.find((layer) => layer.id === 'roads')).toBe(LAYERS[1]);
  });

  it('folds two fades of the same layer into one, not a chain of them', () => {
    const twice = fadeLayer(fadeLayer(ALL_SHOWN, 'dots', 0.5), 'dots', 0.25);
    const applied = applyLayerState(LAYERS, twice);
    const dots = applied.find((layer) => layer.id === 'dots') as Layer;
    const expression = dots.properties?.['circle-opacity'];
    expect(evaluate(expression as never, CONTEXT)).toBeCloseTo(0.25, 12);
  });
});
