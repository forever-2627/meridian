import { describe, expect, it } from 'vitest';
import { latLng } from '../engine/geodesy/types.js';
import type { Feature, Geometry } from '../engine/format/geometry.js';
import { vec2 } from '../engine/geometry/vector.js';
import { Viewport } from '../engine/viewport/camera.js';
import {
  DEFAULT_PICK_TOLERANCE_PX,
  candidateCount,
  distanceToFeature,
  distanceToPath,
  distanceToShape,
  indexFeatures,
  pickAt,
  pickOne,
} from './pick.js';

function view(zoom = 10): Viewport {
  return new Viewport({ centre: latLng(0, 0), zoom, width: 400, height: 300 });
}

function shape(geometry: Geometry, properties: Record<string, unknown> = {}): Feature {
  return { type: 'Feature', geometry, properties };
}

/** A square ring in longitude and latitude, closed. */
function square(size: number): Geometry {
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

describe('distanceToPath', () => {
  it('is zero on the path', () => {
    expect(distanceToPath([vec2(0, 0), vec2(10, 0)], vec2(5, 0))).toBeCloseTo(0, 12);
  });

  it('measures to the nearest segment, not to the nearest vertex', () => {
    const path = [vec2(0, 0), vec2(10, 0), vec2(10, 10)];
    expect(distanceToPath(path, vec2(5, 3))).toBeCloseTo(3, 12);
  });

  it('measures to the end of a segment past its end', () => {
    expect(distanceToPath([vec2(0, 0), vec2(10, 0)], vec2(13, 4))).toBeCloseTo(5, 12);
  });

  it('handles a path of one point, and of none', () => {
    expect(distanceToPath([vec2(3, 4)], vec2(0, 0))).toBeCloseTo(5, 12);
    expect(distanceToPath([], vec2(0, 0))).toBe(Infinity);
  });
});

describe('distanceToShape', () => {
  const outer = [vec2(0, 0), vec2(10, 0), vec2(10, 10), vec2(0, 10)];
  const hole = [vec2(3, 3), vec2(7, 3), vec2(7, 7), vec2(3, 7)];

  it('is zero anywhere inside', () => {
    expect(distanceToShape([outer], vec2(5, 5))).toBe(0);
    expect(distanceToShape([outer], vec2(0.5, 9.5))).toBe(0);
  });

  it('measures to the nearest edge outside', () => {
    expect(distanceToShape([outer], vec2(-4, 5))).toBeCloseTo(4, 12);
  });

  it('treats a hole as outside', () => {
    expect(distanceToShape([outer, hole], vec2(5, 5))).toBeGreaterThan(0);
    expect(distanceToShape([outer, hole], vec2(1, 5))).toBe(0);
  });

  it('measures a point in a hole to the hole edge, so a near miss still catches', () => {
    expect(distanceToShape([outer, hole], vec2(3.5, 5))).toBeCloseTo(0.5, 12);
  });

  it('is infinitely far from a shape with no rings', () => {
    expect(distanceToShape([], vec2(0, 0))).toBe(Infinity);
  });
});

describe('distanceToFeature', () => {
  it('is zero at the pixel a point projects to', () => {
    const viewport = view();
    const at = viewport.project(latLng(0.3, 0.2));
    const feature = shape({ type: 'Point', coordinates: [0.3, 0.2] });
    expect(distanceToFeature(viewport, feature, vec2(at.x, at.y))).toBeCloseTo(0, 9);
  });

  it('takes the nearest of a multipoint', () => {
    const viewport = view();
    const feature = shape({
      type: 'MultiPoint',
      coordinates: [
        [-1, 0],
        [0.2, 0],
      ],
    });
    const near = viewport.project(latLng(0.2, 0));
    expect(distanceToFeature(viewport, feature, vec2(near.x + 2, near.y))).toBeCloseTo(2, 6);
  });

  it('is zero inside a polygon and grows outside it', () => {
    const viewport = view();
    const feature = shape(square(0.4));
    const centre = viewport.project(latLng(0, 0));
    expect(distanceToFeature(viewport, feature, vec2(centre.x, centre.y))).toBe(0);
    const outside = viewport.project(latLng(0.9, 0));
    expect(distanceToFeature(viewport, feature, vec2(outside.x, outside.y))).toBeGreaterThan(5);
  });

  it('is infinitely far from a feature with no geometry', () => {
    const empty: Feature = { type: 'Feature', geometry: null, properties: {} };
    expect(distanceToFeature(view(), empty, vec2(0, 0))).toBe(Infinity);
  });
});

describe('pickAt', () => {
  const viewport = view();
  const dot = shape({ type: 'Point', coordinates: [0, 0] }, { name: 'dot' });
  const area = shape(square(0.5), { name: 'area' });
  const road = shape(
    {
      type: 'LineString',
      coordinates: [
        [-0.8, 0.3],
        [0.8, 0.3],
      ],
    },
    { name: 'road' },
  );

  it('finds what is under the pixel', () => {
    const index = indexFeatures([dot], viewport);
    const at = viewport.project(latLng(0, 0));
    expect(pickOne(index, viewport, vec2(at.x, at.y))?.feature).toBe(dot);
  });

  it('finds nothing where there is nothing', () => {
    const index = indexFeatures([dot], viewport);
    expect(pickOne(index, viewport, vec2(5, 5))).toBeNull();
  });

  it('catches a mark the pointer is merely near', () => {
    const index = indexFeatures([dot], viewport);
    const at = viewport.project(latLng(0, 0));
    expect(pickOne(index, viewport, vec2(at.x + 6, at.y))).not.toBeNull();
    expect(pickOne(index, viewport, vec2(at.x + 40, at.y))).toBeNull();
  });

  it('respects a tolerance of its own', () => {
    const index = indexFeatures([dot], viewport);
    const at = viewport.project(latLng(0, 0));
    const near = vec2(at.x + 6, at.y);
    expect(pickOne(index, viewport, near, { tolerance: 2 })).toBeNull();
    expect(pickOne(index, viewport, near, { tolerance: 20 })).not.toBeNull();
  });

  it('prefers the nearer of two hits', () => {
    const index = indexFeatures([area, dot], viewport);
    const at = viewport.project(latLng(0, 0));
    expect(pickOne(index, viewport, vec2(at.x, at.y))?.feature).toBe(dot);
  });

  it('prefers the one drawn last among equally near hits', () => {
    const under = shape(square(0.5), { name: 'under' });
    const over = shape(square(0.5), { name: 'over' });
    const index = indexFeatures([under, over], viewport);
    const at = viewport.project(latLng(0.1, 0.1));
    expect(pickOne(index, viewport, vec2(at.x, at.y))?.feature).toBe(over);
  });

  it('returns as many hits as it was asked for, nearest first', () => {
    const index = indexFeatures([area, road, dot], viewport);
    const at = viewport.project(latLng(0, 0));
    const hits = pickAt(index, viewport, vec2(at.x, at.y), { limit: 5, tolerance: 400 });
    expect(hits.length).toBeGreaterThan(1);
    for (let i = 1; i < hits.length; i += 1) {
      expect((hits[i] as { distance: number }).distance).toBeGreaterThanOrEqual(
        (hits[i - 1] as { distance: number }).distance,
      );
    }
  });

  it('reports each hit against its place in the array it was given', () => {
    const index = indexFeatures([area, road, dot], viewport);
    const at = viewport.project(latLng(0, 0));
    expect(pickOne(index, viewport, vec2(at.x, at.y))?.order).toBe(2);
  });

  it('numbers entries past a feature that has nothing to draw', () => {
    const nothing: Feature = { type: 'Feature', geometry: null, properties: {} };
    const index = indexFeatures([nothing, dot], viewport);
    const at = viewport.project(latLng(0, 0));
    expect(pickOne(index, viewport, vec2(at.x, at.y))?.order).toBe(1);
  });

  it('refuses a negative tolerance or a limit below one', () => {
    const index = indexFeatures([dot], viewport);
    expect(() => pickAt(index, viewport, vec2(0, 0), { tolerance: -1 })).toThrow(/tolerance/);
    expect(() => pickAt(index, viewport, vec2(0, 0), { limit: 0 })).toThrow(/at least one/);
  });

  it('is a fingertip wide by default', () => {
    expect(DEFAULT_PICK_TOLERANCE_PX).toBeGreaterThanOrEqual(5);
  });
});

describe('the index', () => {
  it('looks at far fewer boxes than it holds', () => {
    const viewport = view(6);
    const many: Feature[] = [];
    for (let i = 0; i < 900; i += 1) {
      const lon = -3 + (i % 30) * 0.2;
      const lat = -3 + Math.floor(i / 30) * 0.2;
      many.push(shape({ type: 'Point', coordinates: [lon, lat] }, { i }));
    }
    const index = indexFeatures(many, viewport);
    const at = viewport.project(latLng(0, 0));
    expect(candidateCount(index, vec2(at.x, at.y))).toBeLessThan(many.length / 20);
  });

  it('finds the same feature the index does when every box is searched', () => {
    const viewport = view();
    const features = [
      shape({ type: 'Point', coordinates: [-0.4, 0.2] }, { name: 'a' }),
      shape({ type: 'Point', coordinates: [0.35, -0.1] }, { name: 'b' }),
      shape({ type: 'Point', coordinates: [0.1, 0.4] }, { name: 'c' }),
    ];
    const index = indexFeatures(features, viewport);
    for (const feature of features) {
      const coordinates = (feature.geometry as { coordinates: readonly number[] }).coordinates;
      const at = viewport.project(latLng(coordinates[0] as number, coordinates[1] as number));
      expect(pickOne(index, viewport, vec2(at.x, at.y))?.feature).toBe(feature);
    }
  });
});
