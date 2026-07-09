import { describe, expect, it } from 'vitest';
import fixture from '../../../testdata/tiling/tiles.json' with { type: 'json' };
import { tileBounds, tileCenter, tileForPosition } from './pyramid.js';
import { tile } from './tile.js';
import { latLng } from '../geodesy/types.js';

describe('tile geography against the shipped fixture', () => {
  it.each(fixture.tiles)('bounds tile $z/$x/$y', ({ x, y, z, west, south, east, north }) => {
    const box = tileBounds(tile(x, y, z));
    expect(box.west).toBeCloseTo(west, 9);
    expect(box.east).toBeCloseTo(east, 9);
    expect(box.south).toBeCloseTo(south, 9);
    expect(box.north).toBeCloseTo(north, 9);
  });

  it.each(fixture.tiles)('centres tile $z/$x/$y inside its own bounds', ({ x, y, z }) => {
    const box = tileBounds(tile(x, y, z));
    const centre = tileCenter(tile(x, y, z));
    expect(centre.lat).toBeLessThan(box.north);
    expect(centre.lat).toBeGreaterThan(box.south);
  });

  it.each(fixture.tiles)('finds tile $z/$x/$y back from a point inside it', ({ x, y, z }) => {
    // A quarter of the way in from the north-west corner, which is inside the
    // tile whichever way the edges round.
    const box = tileBounds(tile(x, y, z));
    const inside = latLng(
      box.west + (box.east - box.west) / 4,
      box.north - (box.north - box.south) / 4,
    );
    const found = tileForPosition(inside, z);
    expect({ x: found.x, y: found.y, z: found.z }).toEqual({ x, y, z });
  });

  it('places the centre of the world tile at the origin', () => {
    const centre = tileCenter(tile(0, 0, 0));
    expect(centre.lon).toBeCloseTo(0, 9);
    expect(centre.lat).toBeCloseTo(0, 9);
  });
});
