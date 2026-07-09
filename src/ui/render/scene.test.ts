import { describe, expect, it } from 'vitest';
import { latLng } from '../../engine/geodesy/types.js';
import type { Feature, Geometry } from '../../engine/format/geometry.js';
import type { Layer } from '../../engine/style/layer.js';
import { Viewport } from '../../engine/viewport/camera.js';
import {
  DEFAULT_TOLERANCE_PX,
  bleedOf,
  buildScene,
  drawsFromLayer,
  layersInScene,
  type CircleDraw,
  type FillDraw,
  type LineDraw,
  type TextDraw,
} from './scene.js';

function view(overrides: Partial<{ zoom: number; width: number; height: number }> = {}): Viewport {
  return new Viewport({
    centre: latLng(0, 0),
    zoom: overrides.zoom ?? 8,
    width: overrides.width ?? 400,
    height: overrides.height ?? 300,
  });
}

function shape(geometry: Geometry, properties: Record<string, unknown> = {}): Feature {
  return { type: 'Feature', geometry, properties };
}

const FILL: Layer = {
  id: 'areas',
  kind: 'fill',
  source: 's',
  properties: { 'fill-colour': '#ff0000' },
};

const LINE: Layer = {
  id: 'roads',
  kind: 'line',
  source: 's',
  properties: { 'line-colour': '#0000ff', 'line-width': 4 },
};

const CIRCLE: Layer = {
  id: 'dots',
  kind: 'circle',
  source: 's',
  properties: { 'circle-colour': '#00ff00', 'circle-radius': 5 },
};

const LABEL: Layer = {
  id: 'names',
  kind: 'symbol',
  source: 's',
  properties: { 'text-field': ['get', 'name'] },
};

/** A square of about a degree, centred on the viewport's centre. */
function squareAround(size = 0.5): Geometry {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [-size, -size],
        [size, -size],
        [size, size],
        [-size, size],
        [-size, -size],
      ],
    ],
  };
}

describe('buildScene', () => {
  it('projects a polygon into screen pixels and reports its layer', () => {
    const scene = buildScene([shape(squareAround())], [FILL], view());
    expect(scene.width).toBe(400);
    expect(scene.height).toBe(300);
    expect(layersInScene(scene)).toEqual(['areas']);
    const draw = scene.draws[0] as FillDraw;
    expect(draw.kind).toBe('fill');
    const ring = draw.rings[0] as readonly { x: number; y: number }[];
    for (const point of ring) {
      expect(Number.isFinite(point.x)).toBe(true);
      expect(Number.isFinite(point.y)).toBe(true);
    }
  });

  it('winds an outer ring clockwise and its hole against it', () => {
    const holed: Geometry = {
      type: 'Polygon',
      coordinates: [
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
          [-1, -1],
        ],
        [
          [-0.4, -0.4],
          [0.4, -0.4],
          [0.4, 0.4],
          [-0.4, 0.4],
          [-0.4, -0.4],
        ],
      ],
    };
    const scene = buildScene([shape(holed)], [FILL], view({ zoom: 9 }));
    const draw = scene.draws[0] as FillDraw;
    expect(draw.rings).toHaveLength(2);
    const signed = (ring: readonly { x: number; y: number }[]): number => {
      let total = 0;
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i] as { x: number; y: number };
        const b = ring[(i + 1) % ring.length] as { x: number; y: number };
        total += a.x * b.y - b.x * a.y;
      }
      return total;
    };
    // Opposite signs, whichever way round the screen's y axis makes "clockwise".
    expect(Math.sign(signed(draw.rings[0] as never))).not.toBe(
      Math.sign(signed(draw.rings[1] as never)),
    );
  });

  it('draws nothing for a fully transparent colour', () => {
    const clear: Layer = { ...FILL, properties: { 'fill-colour': '#ff000000' } };
    expect(buildScene([shape(squareAround())], [clear], view()).draws).toHaveLength(0);
  });

  it('draws nothing for a line of no width', () => {
    const hairless: Layer = { ...LINE, properties: { 'line-width': 0 } };
    const line: Geometry = {
      type: 'LineString',
      coordinates: [
        [-0.5, 0],
        [0.5, 0],
      ],
    };
    expect(buildScene([shape(line)], [hairless], view()).draws).toHaveLength(0);
  });

  it('counts a feature that misses the surface rather than drawing it', () => {
    const far: Geometry = { type: 'Point', coordinates: [40, 40] };
    const scene = buildScene(
      [shape(far), shape({ type: 'Point', coordinates: [0, 0] })],
      [CIRCLE],
      view(),
    );
    expect(scene.skipped).toBe(1);
    expect(scene.draws).toHaveLength(1);
  });

  it('keeps a feature that is off screen by less than its own bleed', () => {
    const viewport = view();
    // Just past the right edge, but inside the radius the circle would draw.
    const edge = viewport.unproject({ x: viewport.width + 3, y: viewport.height / 2 });
    const scene = buildScene(
      [shape({ type: 'Point', coordinates: [edge.lon, edge.lat] })],
      [CIRCLE],
      viewport,
    );
    expect(scene.skipped).toBe(0);
    expect(scene.draws).toHaveLength(1);
  });

  it('splits a line that leaves and re-enters the surface', () => {
    const viewport = view({ zoom: 10 });
    const west = viewport.unproject({ x: -200, y: 150 });
    const east = viewport.unproject({ x: 600, y: 150 });
    // Below the surface, so the path dips out of view and comes back.
    const middleDown = viewport.unproject({ x: 200, y: 400 });
    const line: Geometry = {
      type: 'LineString',
      coordinates: [
        [west.lon, west.lat],
        [middleDown.lon, middleDown.lat],
        [east.lon, east.lat],
      ],
    };
    const scene = buildScene([shape(line)], [LINE], viewport);
    expect(scene.draws.length).toBeGreaterThan(1);
    for (const draw of scene.draws) expect((draw as LineDraw).path.length).toBeGreaterThan(1);
  });

  it('places a circle at the same pixel the viewport projects to', () => {
    const viewport = view();
    const scene = buildScene(
      [shape({ type: 'Point', coordinates: [0.2, 0.1] })],
      [CIRCLE],
      viewport,
    );
    const draw = scene.draws[0] as CircleDraw;
    const expected = viewport.project(latLng(0.2, 0.1));
    expect(draw.at.x).toBeCloseTo(expected.x, 9);
    expect(draw.at.y).toBeCloseTo(expected.y, 9);
    expect(draw.radius).toBe(5);
  });

  it('draws one mark per position of a multipoint', () => {
    const many: Geometry = {
      type: 'MultiPoint',
      coordinates: [
        [-0.2, 0],
        [0, 0],
        [0.2, 0],
      ],
    };
    expect(buildScene([shape(many)], [CIRCLE], view()).draws).toHaveLength(3);
  });

  it('draws one fill per part of a multipolygon', () => {
    const parts: Geometry = {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [-0.6, -0.3],
            [-0.2, -0.3],
            [-0.2, 0.3],
            [-0.6, 0.3],
            [-0.6, -0.3],
          ],
        ],
        [
          [
            [0.2, -0.3],
            [0.6, -0.3],
            [0.6, 0.3],
            [0.2, 0.3],
            [0.2, -0.3],
          ],
        ],
      ],
    };
    expect(buildScene([shape(parts)], [FILL], view()).draws).toHaveLength(2);
  });

  it('makes no draw at all for an empty label', () => {
    const scene = buildScene([shape({ type: 'Point', coordinates: [0, 0] }, {})], [LABEL], view());
    expect(scene.draws).toHaveLength(0);
  });

  it('carries the label text and its anchor through', () => {
    const anchored: Layer = {
      ...LABEL,
      properties: { 'text-field': ['get', 'name'], 'text-anchor': 'left', 'text-size': 14 },
    };
    const scene = buildScene(
      [shape({ type: 'Point', coordinates: [0, 0] }, { name: 'Somewhere' })],
      [anchored],
      view(),
    );
    const draw = scene.draws[0] as TextDraw;
    expect(draw.text).toBe('Somewhere');
    expect(draw.anchor).toBe('left');
    expect(draw.size).toBe(14);
  });

  it('falls back to the centre for an anchor the style invented', () => {
    const odd: Layer = {
      ...LABEL,
      properties: { 'text-field': 'x', 'text-anchor': 'north-by-north-west' },
    };
    const scene = buildScene([shape({ type: 'Point', coordinates: [0, 0] })], [odd], view());
    expect((scene.draws[0] as TextDraw).anchor).toBe('centre');
  });

  it('paints by sort key, and by input order within one key', () => {
    const under: Layer = { ...FILL, id: 'under', properties: { 'fill-sort-key': 0 } };
    const over: Layer = { ...FILL, id: 'over', properties: { 'fill-sort-key': 5 } };
    const scene = buildScene([shape(squareAround())], [over, under], view());
    expect(layersInScene(scene)).toEqual(['under', 'over']);
  });

  it('applies every layer that matches, not only the first', () => {
    const scene = buildScene([shape(squareAround())], [FILL, { ...FILL, id: 'second' }], view());
    expect(drawsFromLayer(scene, 'areas')).toBe(1);
    expect(drawsFromLayer(scene, 'second')).toBe(1);
  });

  it('respects a layer zoom range, inclusive below and exclusive above', () => {
    const banded: Layer = { ...CIRCLE, minZoom: 8, maxZoom: 10 };
    const point = shape({ type: 'Point', coordinates: [0, 0] });
    expect(buildScene([point], [banded], view({ zoom: 7.99 })).draws).toHaveLength(0);
    expect(buildScene([point], [banded], view({ zoom: 8 })).draws).toHaveLength(1);
    expect(buildScene([point], [banded], view({ zoom: 10 })).draws).toHaveLength(0);
  });

  it('draws nothing for a geometry the layer kind cannot use', () => {
    const scene = buildScene([shape({ type: 'Point', coordinates: [0, 0] })], [FILL], view());
    expect(scene.draws).toHaveLength(0);
  });

  it('ignores a feature with no geometry at all', () => {
    const empty: Feature = { type: 'Feature', geometry: null, properties: {} };
    expect(buildScene([empty], [FILL], view()).draws).toHaveLength(0);
  });

  it('simplifies away a point that lies on the line it is in', () => {
    const viewport = view({ zoom: 10 });
    const a = viewport.unproject({ x: 50, y: 150 });
    const b = viewport.unproject({ x: 200, y: 150 });
    const c = viewport.unproject({ x: 350, y: 150 });
    const line: Geometry = {
      type: 'LineString',
      coordinates: [
        [a.lon, a.lat],
        [b.lon, b.lat],
        [c.lon, c.lat],
      ],
    };
    expect((buildScene([shape(line)], [LINE], viewport).draws[0] as LineDraw).path).toHaveLength(2);
  });

  it('keeps that point when the tolerance is zero', () => {
    const viewport = view({ zoom: 10 });
    const a = viewport.unproject({ x: 50, y: 150 });
    const b = viewport.unproject({ x: 200, y: 151 });
    const c = viewport.unproject({ x: 350, y: 150 });
    const line: Geometry = {
      type: 'LineString',
      coordinates: [
        [a.lon, a.lat],
        [b.lon, b.lat],
        [c.lon, c.lat],
      ],
    };
    const kept = buildScene([shape(line)], [LINE], viewport, { tolerance: 0 });
    expect((kept.draws[0] as LineDraw).path).toHaveLength(3);
    const dropped = buildScene([shape(line)], [LINE], viewport, { tolerance: 4 });
    expect((dropped.draws[0] as LineDraw).path).toHaveLength(2);
  });

  it('refuses a negative tolerance', () => {
    expect(() => buildScene([], [FILL], view(), { tolerance: -1 })).toThrow(/tolerance/);
  });

  it('is below anything a display can show by default', () => {
    expect(DEFAULT_TOLERANCE_PX).toBeLessThan(0.5);
  });
});

describe('bleedOf', () => {
  it('grows with half a line width', () => {
    const thin = bleedOf({ layer: 'a', kind: 'line', properties: { 'line-width': 2 } });
    const thick = bleedOf({ layer: 'a', kind: 'line', properties: { 'line-width': 20 } });
    expect(thick - thin).toBeCloseTo(9, 9);
  });

  it('covers a circle radius and its stroke together', () => {
    expect(
      bleedOf({
        layer: 'a',
        kind: 'circle',
        properties: { 'circle-radius': 6, 'circle-stroke-width': 2 },
      }),
    ).toBe(8);
  });

  it('is never negative for a style that sets nothing', () => {
    for (const kind of ['fill', 'line', 'circle', 'symbol'] as const) {
      expect(bleedOf({ layer: 'a', kind, properties: {} })).toBeGreaterThanOrEqual(0);
    }
  });
});
