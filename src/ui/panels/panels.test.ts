import { describe, expect, it } from 'vitest';
import { latLng } from '../../engine/geodesy/types.js';
import type { Layer } from '../../engine/style/layer.js';
import { Viewport } from '../../engine/viewport/camera.js';
import { labelFor } from './LayerList.js';
import { READOUT_PLACES, formatPosition } from './Readout.js';
import { rowsOf, summaryOf, writeValue } from './Inspector.js';

describe('labelFor', () => {
  it('turns an id into something to read', () => {
    const layer = (id: string): Layer => ({ id, kind: 'fill', source: 's' });
    expect(labelFor(layer('place-labels'))).toBe('Place labels');
    expect(labelFor(layer('water'))).toBe('Water');
    expect(labelFor(layer('road_casing'))).toBe('Road casing');
  });

  it('leaves an id that is already a word alone but for its first letter', () => {
    expect(labelFor({ id: 'Parks', kind: 'fill', source: 's' })).toBe('Parks');
  });
});

describe('formatPosition', () => {
  it('writes each ordinate unsigned with its hemisphere', () => {
    expect(formatPosition(latLng(-0.1276, 51.5072))).toBe('51.5072° N  0.1276° W');
    expect(formatPosition(latLng(151.2093, -33.8688))).toBe('33.8688° S  151.2093° E');
  });

  it('quotes to about ten metres, which is what a receiver knows', () => {
    expect(READOUT_PLACES).toBe(4);
    expect(formatPosition(latLng(0, 0))).toBe('0.0000° N  0.0000° E');
  });

  it('reads back the centre of a viewport', () => {
    const viewport = new Viewport({
      centre: latLng(2.3522, 48.8566),
      zoom: 10,
      width: 400,
      height: 300,
    });
    expect(formatPosition(viewport.centre)).toBe('48.8566° N  2.3522° E');
  });
});

describe('the inspector', () => {
  const feature = (properties: Record<string, unknown>, geometry: unknown = null): never =>
    ({ type: 'Feature', geometry, properties }) as never;

  it('writes a missing value as a dash rather than as nothing', () => {
    expect(writeValue(null)).toBe('—');
    expect(writeValue(undefined)).toBe('—');
  });

  it('writes a string as itself, without quotes round it', () => {
    expect(writeValue('Hyde Park')).toBe('Hyde Park');
  });

  it('writes a number and a flag plainly', () => {
    expect(writeValue(3)).toBe('3');
    expect(writeValue(false)).toBe('false');
  });

  it('writes a nested value out rather than as an object', () => {
    expect(writeValue({ a: 1 })).toBe('{"a":1}');
    expect(writeValue([1, 2])).toBe('[1,2]');
  });

  it('lists properties in the order the source gave them', () => {
    const rows = rowsOf(feature({ name: 'Waterloo', kind: 'place', rank: 1 }));
    expect(rows.map(([name]) => name)).toEqual(['name', 'kind', 'rank']);
  });

  it('has nothing to list for a feature with no properties', () => {
    expect(rowsOf(feature({}))).toEqual([]);
  });

  it('summarises what a geometry is made of', () => {
    expect(summaryOf(feature({}, { type: 'Point', coordinates: [0, 0] }))).toBe(
      'Point, 1 position',
    );
    expect(
      summaryOf(
        feature(
          {},
          {
            type: 'LineString',
            coordinates: [
              [0, 0],
              [1, 1],
              [2, 2],
            ],
          },
        ),
      ),
    ).toBe('LineString, 3 positions');
  });

  it('says so when there is no geometry at all', () => {
    expect(summaryOf(feature({}))).toBe('no geometry');
  });
});
