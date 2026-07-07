import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { BLACK, parseColour, sameColour } from './colour.js';
import type { StyleContext } from './expression.js';
import {
  LAYER_KINDS,
  checkLayer,
  colourOf,
  defaultsFor,
  layerApplies,
  layersOverlap,
  orderForDrawing,
  resolveLayer,
  resolveProperty,
  styleFeature,
  styleFeatureAll,
  zoomRangeOf,
  type Layer,
} from './layer.js';

function context(
  properties: Record<string, unknown> = {},
  zoom = 10,
  geometryType = 'LineString',
): StyleContext {
  return { properties, zoom, geometryType };
}

const ROADS: Layer = {
  id: 'roads',
  kind: 'line',
  source: 'osm',
  appliesTo: ['LineString', 'MultiLineString'],
  filter: ['has', 'highway'],
  properties: {
    'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 16, 8],
    'line-colour': '#ff0000',
  },
};

describe('checkLayer', () => {
  it('accepts a well-formed layer', () => {
    expect(() => checkLayer(ROADS)).not.toThrow();
  });

  it('names every kind it knows', () => {
    expect(LAYER_KINDS).toHaveLength(4);
    for (const kind of LAYER_KINDS)
      expect(Object.keys(defaultsFor(kind)).length).toBeGreaterThan(3);
  });

  it('refuses a missing id, kind or source', () => {
    for (const bad of [
      { ...ROADS, id: '' },
      { ...ROADS, kind: 'raster' as never },
      { ...ROADS, source: '' },
    ]) {
      try {
        checkLayer(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('refuses a property the kind does not have', () => {
    // Which catches a fill property typed into a line layer, the commonest way
    // a rule silently does nothing at all.
    try {
      checkLayer({ ...ROADS, properties: { 'fill-colour': '#000' } });
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a zoom range with no room in it', () => {
    for (const bad of [
      { ...ROADS, minZoom: 12, maxZoom: 8 },
      { ...ROADS, minZoom: 10, maxZoom: 10 },
      { ...ROADS, minZoom: Number.NaN },
    ]) {
      try {
        checkLayer(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'INVALID_ZOOM')).toBe(true);
      }
    }
  });

  it('checks the filter and the property expressions', () => {
    for (const bad of [
      { ...ROADS, filter: ['case', true, 1] as never },
      {
        ...ROADS,
        properties: { 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 0, 2] as never },
      },
    ]) {
      try {
        checkLayer(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('layerApplies', () => {
  it('holds when the filter holds', () => {
    expect(layerApplies(ROADS, context({ highway: 'primary' }))).toBe(true);
    expect(layerApplies(ROADS, context({}))).toBe(false);
  });

  it('minds the geometry type', () => {
    expect(layerApplies(ROADS, context({ highway: 'x' }, 10, 'Polygon'))).toBe(false);
    expect(layerApplies(ROADS, context({ highway: 'x' }, 10, 'MultiLineString'))).toBe(true);
  });

  it('applies to every type when none are named', () => {
    const any: Layer = { id: 'a', kind: 'fill', source: 'osm' };
    for (const type of ['Point', 'Polygon', 'LineString']) {
      expect(layerApplies(any, context({}, 10, type))).toBe(true);
    }
  });

  it('hands over at the zoom boundary exactly once', () => {
    // Inclusive below, exclusive above, like the tile pyramid. Two layers
    // meeting at 12 must not both draw there.
    const low: Layer = { id: 'low', kind: 'fill', source: 'osm', minZoom: 8, maxZoom: 12 };
    const high: Layer = { id: 'high', kind: 'fill', source: 'osm', minZoom: 12, maxZoom: 16 };
    expect(layerApplies(low, context({}, 12))).toBe(false);
    expect(layerApplies(high, context({}, 12))).toBe(true);
    expect(layerApplies(low, context({}, 11.999))).toBe(true);
  });

  it('is unbounded where a zoom is not given', () => {
    const any: Layer = { id: 'a', kind: 'fill', source: 'osm' };
    expect(zoomRangeOf(any)).toEqual([-Infinity, Infinity]);
    expect(layerApplies(any, context({}, 0))).toBe(true);
    expect(layerApplies(any, context({}, 22))).toBe(true);
  });

  it('applies with no filter at all', () => {
    expect(layerApplies({ id: 'a', kind: 'fill', source: 'osm' }, context({}))).toBe(true);
  });
});

describe('resolveProperty', () => {
  it('evaluates an expression against the feature', () => {
    expect(resolveProperty(ROADS, 'line-width', context({}, 8))).toBeCloseTo(1, 9);
    expect(resolveProperty(ROADS, 'line-width', context({}, 16))).toBeCloseTo(8, 9);
    expect(resolveProperty(ROADS, 'line-width', context({}, 12))).toBeCloseTo(4.5, 9);
  });

  it('falls back to the documented default', () => {
    expect(resolveProperty(ROADS, 'line-opacity', context({}))).toBe(1);
    expect(resolveProperty(ROADS, 'line-cap', context({}))).toBe('butt');
  });

  it('reads a colour written as a string as a colour', () => {
    // So a consumer never has to ask which of the two forms it has been given.
    const value = resolveProperty(ROADS, 'line-colour', context({}));
    expect(sameColour(value as never, parseColour('#ff0000'))).toBe(true);
  });

  it('refuses a property the kind does not have', () => {
    try {
      resolveProperty(ROADS, 'fill-colour', context({}));
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('resolveLayer', () => {
  it('resolves every property the kind carries', () => {
    const resolved = resolveLayer(ROADS, context({}, 8));
    expect(Object.keys(resolved).sort()).toEqual(Object.keys(defaultsFor('line')).sort());
  });

  it('leaves nothing undefined', () => {
    // A resolved style has to be complete, so nothing downstream needs a second
    // set of defaults of its own.
    for (const kind of LAYER_KINDS) {
      const resolved = resolveLayer({ id: 'a', kind, source: 'osm' }, context({}));
      for (const value of Object.values(resolved)) expect(value).toBeDefined();
    }
  });

  it('gives the defaults of its kind when the layer sets nothing', () => {
    const resolved = resolveLayer({ id: 'a', kind: 'circle', source: 'osm' }, context({}));
    expect(resolved['circle-radius']).toBe(4);
    expect(colourOf(resolved, 'circle-colour')).toEqual(BLACK);
  });

  it('cannot be edited', () => {
    expect(Object.isFrozen(resolveLayer(ROADS, context({})))).toBe(true);
  });
});

describe('styleFeature', () => {
  const specific: Layer = {
    id: 'motorways',
    kind: 'line',
    source: 'osm',
    filter: ['==', ['get', 'highway'], 'motorway'],
    properties: { 'line-width': 6 },
  };
  const general: Layer = {
    id: 'other-roads',
    kind: 'line',
    source: 'osm',
    filter: ['has', 'highway'],
    properties: { 'line-width': 1 },
  };

  it('takes the first layer that applies', () => {
    // Order is the rule, so a general layer after a specific one is a fallback
    // and not a second coat of paint.
    const styled = styleFeature([specific, general], context({ highway: 'motorway' }));
    expect(styled?.layer).toBe('motorways');
    expect(styled?.properties['line-width']).toBe(6);
  });

  it('falls through to the general layer', () => {
    const styled = styleFeature([specific, general], context({ highway: 'track' }));
    expect(styled?.layer).toBe('other-roads');
  });

  it('gives null when nothing applies', () => {
    expect(styleFeature([specific, general], context({}))).toBeNull();
  });

  it('reports every layer that applies when asked for all of them', () => {
    const all = styleFeatureAll([specific, general], context({ highway: 'motorway' }));
    expect(all.map((entry) => entry.layer)).toEqual(['motorways', 'other-roads']);
  });
});

describe('orderForDrawing', () => {
  it('orders by sort key', () => {
    const styled = [
      { layer: 'c', kind: 'fill' as const, properties: { 'fill-sort-key': 3 } },
      { layer: 'a', kind: 'fill' as const, properties: { 'fill-sort-key': 1 } },
      { layer: 'b', kind: 'fill' as const, properties: { 'fill-sort-key': 2 } },
    ];
    expect(orderForDrawing(styled).map((entry) => entry.layer)).toEqual(['a', 'b', 'c']);
  });

  it('keeps input order among equal keys', () => {
    // A stable order matters more than a fast sort: two features with the same
    // key must come out the same way every frame or the map flickers.
    const styled = ['x', 'y', 'z'].map((layer) => ({
      layer,
      kind: 'fill' as const,
      properties: { 'fill-sort-key': 0 },
    }));
    expect(orderForDrawing(styled).map((entry) => entry.layer)).toEqual(['x', 'y', 'z']);
    expect(orderForDrawing(orderForDrawing(styled))).toEqual(orderForDrawing(styled));
  });

  it('treats a missing key as zero', () => {
    const styled = [
      { layer: 'none', kind: 'fill' as const, properties: {} },
      { layer: 'below', kind: 'fill' as const, properties: { 'fill-sort-key': -1 } },
    ];
    expect(orderForDrawing(styled).map((entry) => entry.layer)).toEqual(['below', 'none']);
  });
});

describe('layersOverlap', () => {
  const base: Layer = { id: 'a', kind: 'fill', source: 'osm', minZoom: 0, maxZoom: 10 };

  it('sees two layers that can draw the same feature', () => {
    expect(layersOverlap(base, { ...base, id: 'b' })).toBe(true);
  });

  it('does not see two on different sources', () => {
    expect(layersOverlap(base, { ...base, id: 'b', source: 'other' })).toBe(false);
  });

  it('does not see two whose zoom ranges meet at a boundary', () => {
    expect(layersOverlap(base, { ...base, id: 'b', minZoom: 10, maxZoom: 20 })).toBe(false);
  });

  it('does not see two on different geometry types', () => {
    expect(
      layersOverlap(
        { ...base, appliesTo: ['Polygon'] },
        { ...base, id: 'b', appliesTo: ['LineString'] },
      ),
    ).toBe(false);
  });

  it('sees one that names no types as overlapping everything', () => {
    expect(layersOverlap({ ...base, appliesTo: ['Polygon'] }, { ...base, id: 'b' })).toBe(true);
  });
});
