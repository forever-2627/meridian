import { describe, expect, it } from 'vitest';
import { latLng } from '../engine/geodesy/types.js';
import { checkLayer } from '../engine/style/layer.js';
import { Viewport } from '../engine/viewport/camera.js';
import { buildScene, layersInScene } from './render/scene.js';
import { SAMPLE_FEATURES, SAMPLE_LAYERS } from './sample.js';

function london(zoom: number): Viewport {
  return new Viewport({ centre: latLng(-0.1276, 51.5072), zoom, width: 800, height: 600 });
}

describe('the sample style', () => {
  it('is a set of layers the style package accepts', () => {
    for (const layer of SAMPLE_LAYERS) expect(() => checkLayer(layer)).not.toThrow();
  });

  it('names every layer once', () => {
    const ids = SAMPLE_LAYERS.map((layer) => layer.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('the sample data', () => {
  it('carries all three geometry kinds the style draws', () => {
    const kinds = new Set(SAMPLE_FEATURES.map((feature) => feature.geometry?.type));
    expect(kinds).toContain('Polygon');
    expect(kinds).toContain('LineString');
    expect(kinds).toContain('Point');
  });

  it('closes every polygon ring', () => {
    for (const feature of SAMPLE_FEATURES) {
      if (feature.geometry?.type !== 'Polygon') continue;
      for (const ring of feature.geometry.coordinates) {
        expect(ring[0]).toEqual(ring[ring.length - 1]);
      }
    }
  });

  it('draws something for every layer at the zoom it opens on', () => {
    const scene = buildScene(SAMPLE_FEATURES, SAMPLE_LAYERS, london(11));
    for (const layer of SAMPLE_LAYERS) expect(layersInScene(scene)).toContain(layer.id);
  });

  it('paints the parks under the river and the labels over both', () => {
    const order = layersInScene(buildScene(SAMPLE_FEATURES, SAMPLE_LAYERS, london(11)));
    expect(order.indexOf('parks')).toBeLessThan(order.indexOf('water'));
    expect(order.indexOf('water')).toBeLessThan(order.indexOf('place-labels'));
  });

  it('holds the labels back until there is room for them', () => {
    expect(layersInScene(buildScene(SAMPLE_FEATURES, SAMPLE_LAYERS, london(9)))).not.toContain(
      'place-labels',
    );
  });

  it('widens the river as the map is zoomed in', () => {
    const widthAt = (zoom: number): number => {
      const scene = buildScene(SAMPLE_FEATURES, SAMPLE_LAYERS, london(zoom));
      const line = scene.draws.find((draw) => draw.layer === 'water');
      return line !== undefined && line.kind === 'line' ? line.width : 0;
    };
    expect(widthAt(13)).toBeGreaterThan(widthAt(10));
  });

  it('skips the features that are nowhere near the surface', () => {
    const scene = buildScene(SAMPLE_FEATURES, SAMPLE_LAYERS, london(14));
    expect(scene.skipped).toBeGreaterThan(0);
    expect(scene.draws.length).toBeGreaterThan(0);
  });
});
