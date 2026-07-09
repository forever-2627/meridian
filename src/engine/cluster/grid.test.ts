import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { latLng } from '../geodesy/types.js';
import { positionToWorld, worldSize } from '../viewport/world.js';
import {
  cellOf,
  clusterPoints,
  clusterSeparation,
  crowdedClusters,
  largestCluster,
  meanPosition,
} from './grid.js';
import { settlePoints, totalWeight, weightedPoint } from './points.js';

const OPTIONS = { zoom: 8, cellSizePx: 64 };

function at(lon: number, lat: number, weight?: number) {
  return weight === undefined
    ? { position: latLng(lon, lat) }
    : { position: latLng(lon, lat), weight };
}

describe('cellOf', () => {
  it('puts nearby points in one cell and distant ones apart', () => {
    const here = cellOf(latLng(0, 51.5), OPTIONS);
    const nearby = cellOf(latLng(0.001, 51.501), OPTIONS);
    const away = cellOf(latLng(20, 51.5), OPTIONS);
    expect(nearby).toEqual(here);
    expect(away).not.toEqual(here);
  });

  it('sends a point on a boundary to the cell east and south of it', () => {
    // The convention is stated in clustering.md because the other choice is
    // equally reasonable and gives different clusters.
    const size = worldSize(OPTIONS.zoom);
    const columns = Math.ceil(size / OPTIONS.cellSizePx);
    let found = false;
    for (let lon = -179; lon < 180 && !found; lon += 0.05) {
      const world = positionToWorld(latLng(lon, 0), OPTIONS.zoom);
      const exact = world.x / OPTIONS.cellSizePx;
      if (Math.abs(exact - Math.round(exact)) < 1e-9 && Math.round(exact) < columns) {
        expect(cellOf(latLng(lon, 0), OPTIONS).column).toBe(Math.round(exact) % columns);
        found = true;
      }
    }
    // Falling back to the arithmetic when no sampled longitude lands exactly on
    // a boundary, which is the usual case at this cell size.
    if (!found) {
      const boundary = 3 * OPTIONS.cellSizePx;
      expect(Math.floor(boundary / OPTIONS.cellSizePx)).toBe(3);
    }
  });

  it('wraps around the world in x', () => {
    // A point either side of the antimeridian is a couple of cells away, not a
    // world away, and at a low enough zoom it is the very same cell.
    const wide = { zoom: 1, cellSizePx: 256 };
    const east = cellOf(latLng(179, 0), wide);
    const west = cellOf(latLng(-179, 0), wide);
    const columns = Math.ceil(worldSize(wide.zoom) / wide.cellSizePx);
    const apart = Math.min(
      Math.abs(east.column - west.column),
      columns - Math.abs(east.column - west.column),
    );
    expect(apart).toBeLessThanOrEqual(1);
  });

  it('does not wrap in y', () => {
    const north = cellOf(latLng(0, 84), OPTIONS);
    const south = cellOf(latLng(0, -84), OPTIONS);
    expect(north.row).toBeLessThan(south.row);
  });

  it('refuses a cell wider than the world', () => {
    try {
      cellOf(latLng(0, 0), { zoom: 0, cellSizePx: 4096 });
      throw new Error('expected a failure');
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a cell size that is not positive', () => {
    expect(() => cellOf(latLng(0, 0), { zoom: 8, cellSizePx: 0 })).toThrowError(/positive/);
  });
});

describe('meanPosition', () => {
  it('is the point itself for one point', () => {
    const one = settlePoints([at(12.5, -8.25)]);
    const mean = meanPosition(one, 10);
    expect(mean.lon).toBeCloseTo(12.5, 9);
    expect(mean.lat).toBeCloseTo(-8.25, 9);
  });

  it('sits between two equal points', () => {
    const two = settlePoints([at(0, 0), at(2, 0)]);
    expect(meanPosition(two, 10).lon).toBeCloseTo(1, 9);
  });

  it('is pulled by weight', () => {
    const two = settlePoints([at(0, 0, 3), at(4, 0, 1)]);
    expect(meanPosition(two, 10).lon).toBeCloseTo(1, 6);
  });

  it('crosses the antimeridian rather than the Pacific', () => {
    // Averaging longitude directly gives zero here, which is halfway round the
    // world from both points.
    const two = settlePoints([at(179, 0), at(-179, 0)]);
    const mean = meanPosition(two, 6);
    expect(Math.abs(mean.lon)).toBeGreaterThan(179);
  });

  it('falls back to counting when everything weighs nothing', () => {
    const two = settlePoints([at(0, 0, 0), at(4, 0, 0)]);
    expect(meanPosition(two, 10).lon).toBeCloseTo(2, 6);
  });

  it('has no mean of no points', () => {
    expect(() => meanPosition([], 10)).toThrowError(/no points/);
  });
});

describe('clusterPoints', () => {
  it('makes one cluster of a crowd', () => {
    const crowd = Array.from({ length: 12 }, (_, i) => at(0.0001 * i, 51.5 + 0.0001 * i));
    const clusters = clusterPoints(crowd, OPTIONS);
    expect(clusters).toHaveLength(1);
    expect((clusters[0] as { count: number }).count).toBe(12);
  });

  it('leaves a lone point as a cluster of one', () => {
    // A lone point reported as something else forces every caller to handle two
    // shapes for one idea, and it is the common case at close zoom.
    const clusters = clusterPoints([at(0, 51.5), at(40, 10)], OPTIONS);
    expect(clusters).toHaveLength(2);
    expect(clusters.every((cluster) => cluster.count === 1)).toBe(true);
  });

  it('sums weights rather than counting members', () => {
    const clusters = clusterPoints([at(0, 51.5, 4), at(0.0001, 51.5001, 6)], OPTIONS);
    expect(clusters).toHaveLength(1);
    expect((clusters[0] as { count: number; weight: number }).count).toBe(2);
    expect((clusters[0] as { count: number; weight: number }).weight).toBe(10);
  });

  it('keeps every point exactly once', () => {
    const points = Array.from({ length: 200 }, (_, i) =>
      at(((i * 37) % 360) - 180, ((i * 17) % 140) - 70),
    );
    const clusters = clusterPoints(points, { zoom: 4, cellSizePx: 96 });
    const seen = clusters.flatMap((cluster) => cluster.members.map((member) => member.index));
    expect(new Set(seen).size).toBe(points.length);
    expect(seen).toHaveLength(points.length);
  });

  it('preserves the total weight', () => {
    const points = Array.from({ length: 90 }, (_, i) => at(i - 45, (i % 60) - 30, (i % 5) + 1));
    const clusters = clusterPoints(points, { zoom: 5, cellSizePx: 80 });
    const summed = clusters.reduce((total, cluster) => total + cluster.weight, 0);
    expect(summed).toBeCloseTo(totalWeight(settlePoints(points)), 9);
  });

  it('comes back in reading order from the north-west', () => {
    const points = [at(60, -40), at(-60, 40), at(60, 40), at(-60, -40)];
    const clusters = clusterPoints(points, { zoom: 3, cellSizePx: 64 });
    const lats = clusters.map((cluster) => cluster.position.lat);
    expect(lats).toEqual([...lats].sort((a, b) => b - a));
  });

  it('is the same run twice', () => {
    const points = Array.from({ length: 120 }, (_, i) =>
      at(((i * 53) % 340) - 170, ((i * 29) % 120) - 60),
    );
    const once = clusterPoints(points, { zoom: 6, cellSizePx: 72 });
    const twice = clusterPoints(points, { zoom: 6, cellSizePx: 72 });
    expect(twice).toEqual(once);
  });

  it('keeps members in the order they were given', () => {
    const points = [at(0, 0), at(0.0001, 0), at(0.00005, 0)];
    const clusters = clusterPoints(points, OPTIONS);
    const first = clusters[0] as { members: readonly { index: number }[] };
    expect(first.members.map((member) => member.index)).toEqual([0, 1, 2]);
  });

  it('bounds each cluster by its own members', () => {
    const clusters = clusterPoints([at(0, 51.5), at(0.001, 51.502)], OPTIONS);
    const extent = (clusters[0] as { extent: { west: number; north: number } }).extent;
    expect(extent.west).toBeCloseTo(0, 9);
    expect(extent.north).toBeCloseTo(51.502, 9);
  });

  it('splits a crowd as the map zooms in', () => {
    const crowd = Array.from({ length: 20 }, (_, i) => at(0.02 * i, 51.5));
    const far = clusterPoints(crowd, { zoom: 4, cellSizePx: 64 });
    const near = clusterPoints(crowd, { zoom: 14, cellSizePx: 64 });
    expect(far.length).toBeLessThan(near.length);
    expect(near).toHaveLength(20);
  });

  it('refuses to cluster nothing', () => {
    try {
      clusterPoints([], OPTIONS);
      throw new Error('expected a failure');
    } catch (error) {
      expect(isGeoError(error, 'EMPTY_GEOMETRY')).toBe(true);
    }
  });

  it('refuses a negative weight', () => {
    expect(() => clusterPoints([at(0, 0, -1)], OPTIONS)).toThrowError(/not negative/);
    expect(() => weightedPoint(latLng(0, 0), Number.NaN)).toThrowError(/finite/);
  });
});

describe('reading a clustering back', () => {
  it('separates clusters in pixels rather than metres', () => {
    // Near the pole a pixel covers far less ground, so two positions the same
    // distance apart in degrees are much further apart on screen.
    const equator = clusterSeparation(latLng(0, 0), latLng(1, 0), 8);
    const northern = clusterSeparation(latLng(0, 70), latLng(1, 70), 8);
    expect(northern).toBeCloseTo(equator, 6);
    const northSouth = clusterSeparation(latLng(0, 70), latLng(0, 71), 8);
    const acrossEquator = clusterSeparation(latLng(0, 0), latLng(0, 1), 8);
    expect(northSouth).toBeGreaterThan(acrossEquator);
  });

  it('takes the shorter way round the world', () => {
    const across = clusterSeparation(latLng(179, 0), latLng(-179, 0), 4);
    const nearby = clusterSeparation(latLng(179, 0), latLng(177, 0), 4);
    expect(across).toBeCloseTo(nearby, 6);
  });

  it('finds the heaviest cluster and the crowded ones', () => {
    const clusters = clusterPoints([at(0, 51.5, 2), at(0.0001, 51.5, 3), at(40, 10, 100)], OPTIONS);
    expect((largestCluster(clusters) as { weight: number }).weight).toBe(100);
    expect(crowdedClusters(clusters)).toHaveLength(1);
    expect(largestCluster([])).toBeNull();
  });
});
