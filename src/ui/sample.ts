import type { Feature, Geometry } from '../engine/format/geometry.js';
import type { Layer } from '../engine/style/layer.js';

function shape(geometry: Geometry, properties: Record<string, unknown>): Feature {
  return { type: 'Feature', geometry, properties: Object.freeze(properties) };
}

function place(name: string, lon: number, lat: number, rank: number): Feature {
  return shape({ type: 'Point', coordinates: [lon, lat] }, { kind: 'place', name, rank });
}

function water(name: string, coordinates: readonly (readonly [number, number])[]): Feature {
  return shape({ type: 'LineString', coordinates }, { kind: 'water', name });
}

function park(name: string, ring: readonly (readonly [number, number])[]): Feature {
  return shape(
    { type: 'Polygon', coordinates: [[...ring, ring[0] as [number, number]]] },
    {
      kind: 'park',
      name,
    },
  );
}

/**
 * A small dataset to draw while there is no source to load from.
 *
 * Coarse on purpose. It is here so the renderer has something with all four
 * geometry kinds in it, not as a claim about where anything is, and it goes as
 * soon as a real source arrives.
 */
export const SAMPLE_FEATURES: readonly Feature[] = Object.freeze([
  park('Hyde Park', [
    [-0.1757, 51.5024],
    [-0.1502, 51.5024],
    [-0.1502, 51.5127],
    [-0.1757, 51.5127],
  ]),
  park('Regent’s Park', [
    [-0.1662, 51.5225],
    [-0.1443, 51.5225],
    [-0.1443, 51.5333],
    [-0.1662, 51.5333],
  ]),
  park('Green Park', [
    [-0.1486, 51.5017],
    [-0.1387, 51.5017],
    [-0.1387, 51.5077],
    [-0.1486, 51.5077],
  ]),
  water('River Thames', [
    [-0.2298, 51.4712],
    [-0.1874, 51.4854],
    [-0.1477, 51.4864],
    [-0.1235, 51.5013],
    [-0.0975, 51.5075],
    [-0.0759, 51.5081],
    [-0.0489, 51.5065],
    [-0.0234, 51.5011],
    [0.0037, 51.4988],
  ]),
  place('Charing Cross', -0.1247, 51.5074, 1),
  place('King’s Cross', -0.124, 51.5308, 1),
  place('Paddington', -0.1759, 51.5154, 2),
  place('Waterloo', -0.1133, 51.5031, 1),
  place('Liverpool Street', -0.0817, 51.5178, 2),
  place('Victoria', -0.1448, 51.4952, 2),
  place('Camden Town', -0.1426, 51.5392, 3),
  place('Greenwich', -0.0098, 51.4826, 3),
]);

/**
 * A style over that dataset.
 *
 * The layers are in drawing order and lean on it: water is listed after the
 * parks so a river crossing one is drawn over it, and the labels are listed last
 * because a label under a shape is worse than no label.
 */
export const SAMPLE_LAYERS: readonly Layer[] = Object.freeze([
  {
    id: 'parks',
    kind: 'fill',
    source: 'sample',
    appliesTo: ['Polygon', 'MultiPolygon'],
    filter: ['==', ['get', 'kind'], 'park'],
    properties: {
      'fill-colour': '#cfe3c4',
      'fill-outline-colour': '#a9c79a',
    },
  },
  {
    id: 'water',
    kind: 'line',
    source: 'sample',
    appliesTo: ['LineString', 'MultiLineString'],
    filter: ['==', ['get', 'kind'], 'water'],
    properties: {
      'line-colour': '#8ab6d6',
      'line-cap': 'round',
      'line-join': 'round',
      // Wider as the map is zoomed in, so the river keeps its apparent width on
      // the ground instead of thinning to a thread.
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 14, 14],
      'line-sort-key': 1,
    },
  },
  {
    id: 'places',
    kind: 'circle',
    source: 'sample',
    appliesTo: ['Point'],
    filter: ['==', ['get', 'kind'], 'place'],
    properties: {
      'circle-colour': '#ffffff',
      'circle-stroke-colour': '#33404d',
      'circle-stroke-width': 1.5,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2, 15, 6],
      'circle-sort-key': 2,
    },
  },
  {
    id: 'place-labels',
    kind: 'symbol',
    source: 'sample',
    appliesTo: ['Point'],
    // The minor places only once there is room for them. A label that appears
    // at the zoom its own circle does is a label that never has anywhere to go.
    filter: ['<=', ['get', 'rank'], 2],
    minZoom: 11,
    properties: {
      'text-field': ['get', 'name'],
      'text-colour': '#33404d',
      'text-anchor': 'left',
      'text-size': 12,
      'symbol-sort-key': 3,
    },
  },
]);
