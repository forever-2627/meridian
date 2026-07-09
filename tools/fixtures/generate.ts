/**
 * Write the fixtures under `testdata/`.
 *
 * Run with `npm run fixtures:generate`. Every value comes from `derive.ts`,
 * which does not import the engine; this file arranges the cases, checks each
 * one satisfies the property it is there to demonstrate, and writes it out.
 *
 * A case that fails its own check stops the run rather than being written with
 * a note, because a fixture nobody trusts is worse than no fixture: the suite
 * goes on passing and the file quietly stops meaning anything.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EARTH_MEAN_RADIUS_M,
  aspectDegrees,
  chordDistance,
  encodePath,
  equatorArc,
  interpolateOnSphere,
  meridianArc,
  paraboloid,
  slopeDegrees,
  steppedBearing,
  tileEdges,
  tiltedPlane,
  type AnalyticSurface,
  type Point,
} from './derive.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const PLACES: readonly Point[] = [
  { name: 'greenwich', lon: 0, lat: 51.4779 },
  { name: 'reykjavik', lon: -21.9426, lat: 64.1466 },
  { name: 'quito', lon: -78.4678, lat: -0.1807 },
  { name: 'singapore', lon: 103.8198, lat: 1.3521 },
  { name: 'wellington', lon: 174.7762, lat: -41.2865 },
  { name: 'cape-town', lon: 18.4241, lat: -33.9249 },
  { name: 'anchorage', lon: -149.9003, lat: 61.2181 },
  { name: 'suva', lon: 178.4419, lat: -18.1416 },
];

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`fixture check failed: ${message}`);
}

function write(relative: string, value: unknown): void {
  const path = join(ROOT, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  process.stdout.write(`wrote ${relative}\n`);
}

function pairs<T>(items: readonly T[]): Array<readonly [T, T]> {
  const out: Array<readonly [T, T]> = [];
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) out.push([items[i] as T, items[j] as T]);
  }
  return out;
}

function sphericalFixture(): unknown {
  const cases = pairs(PLACES).map(([from, to]) => {
    const metres = chordDistance(from, to);
    const bearing = steppedBearing(from, to);
    const reverse = steppedBearing(to, from);
    const half = interpolateOnSphere(from, to, 0.5);
    // The midpoint is equidistant by construction, which is the property worth
    // checking before it is written: a slerp that had drifted would still look
    // like a point somewhere between the two.
    const toHalf = chordDistance(from, { name: 'half', ...half });
    check(Math.abs(toHalf - metres / 2) < 1e-6, `midpoint of ${from.name}-${to.name}`);
    check(metres > 0, `distance ${from.name}-${to.name}`);
    return {
      from: from.name,
      to: to.name,
      metres,
      initialBearing: bearing,
      reverseInitialBearing: reverse,
      midpoint: { lon: half.lon, lat: half.lat },
      quarter: interpolateOnSphere(from, to, 0.25),
    };
  });
  return {
    note: 'great-circle values derived from chord length and a stepped bearing',
    radiusMetres: EARTH_MEAN_RADIUS_M,
    places: PLACES,
    cases,
  };
}

function geodesicFixture(): unknown {
  const meridians = [
    [0, 10],
    [0, 45],
    [10, 60],
    [-30, 30],
    [50, 51],
    [-80, -79],
  ].map(([a, b]) => {
    const metres = meridianArc(a as number, b as number);
    const coarse = meridianArc(a as number, b as number, 100);
    // Ten times fewer panels must not move the answer by a millimetre, or the
    // integral has not converged and the number written out is the panel
    // count rather than the arc. What separates them at a millimetre is the
    // rounding of a few thousand additions of six million, not the rule.
    check(Math.abs(metres - coarse) < 1e-3, `meridian arc ${a}-${b} has not converged`);
    return { fromLat: a, toLat: b, lon: 7.5, metres };
  });
  const equators = [
    [0, 1],
    [0, 45],
    [-20, 20],
    [170, -170],
  ].map(([a, b]) => ({
    fromLon: a,
    toLon: b,
    metres: equatorArc(a as number, b as number),
  }));
  return {
    note: 'meridian arcs by Simpson integration of the meridional radius; equator arcs exact',
    ellipsoid: 'WGS84',
    meridians,
    equators,
  };
}

function tileFixture(): unknown {
  const tiles = [
    [0, 0, 0],
    [1, 1, 1],
    [3, 5, 3],
    [10, 12, 5],
    [512, 340, 10],
    [8192, 5461, 14],
  ].map(([x, y, z]) => {
    const edges = tileEdges(x as number, y as number, z as number);
    check(edges.east > edges.west, `tile ${x}/${y}/${z} has no width`);
    check(edges.north > edges.south, `tile ${x}/${y}/${z} has no height`);
    return { x, y, z, ...edges };
  });
  return { note: 'tile edges from the tiling scheme, not from the plane machinery', tiles };
}

function polylineFixture(): unknown {
  const paths: Array<{ name: string; precision: number; path: Array<[number, number]> }> = [
    {
      name: 'ascending',
      precision: 5,
      path: [
        [-120.2, 38.5],
        [-120.95, 40.7],
        [-126.453, 43.252],
      ],
    },
    {
      name: 'repeated',
      precision: 5,
      path: [
        [1, 1],
        [1, 1],
        [1.00001, 1],
      ],
    },
    {
      name: 'crossing-zero',
      precision: 5,
      path: [
        [-0.001, 0.001],
        [0.001, -0.001],
      ],
    },
    {
      name: 'coarse',
      precision: 4,
      path: [
        [-3.1234, 55.9876],
        [-3.2, 56.1],
      ],
    },
    {
      name: 'fine',
      precision: 6,
      path: [
        [139.6917, 35.6895],
        [139.7, 35.69],
      ],
    },
  ];
  return {
    note: 'encoded from the published algorithm, not from the engine encoder',
    cases: paths.map((entry) => ({ ...entry, encoded: encodePath(entry.path, entry.precision) })),
  };
}

/** Sample an analytic surface onto a grid, keeping what it is known to be. */
function sampleSurface(surface: AnalyticSurface, spacingMetres: number, side: number): unknown {
  const heights: number[] = [];
  for (let row = 0; row < side; row += 1) {
    for (let column = 0; column < side; column += 1) {
      // Row zero is the north edge, so north grows as the row falls.
      heights.push(surface.height(column * spacingMetres, (side - 1 - row) * spacingMetres));
    }
  }
  const expected = [];
  for (let row = 1; row < side - 1; row += 1) {
    for (let column = 1; column < side - 1; column += 1) {
      const g = surface.gradient(column * spacingMetres, (side - 1 - row) * spacingMetres);
      const slope = slopeDegrees(g.dzdEast, g.dzdNorth);
      check(slope >= 0 && slope < 90, `${surface.name} slope at ${column},${row}`);
      expected.push({
        column,
        row,
        slopeDegrees: slope,
        aspectDegrees: aspectDegrees(g.dzdEast, g.dzdNorth),
      });
    }
  }
  return { name: surface.name, side, spacingMetres, heights, expected };
}

function surfaceFixture(): unknown {
  const spacing = 30;
  return {
    note: 'heights sampled from surfaces whose slope and aspect are known in closed form',
    surfaces: [
      sampleSurface(tiltedPlane('east-facing', -0.1, 0), spacing, 5),
      sampleSurface(tiltedPlane('north-facing', 0, 0.1), spacing, 5),
      sampleSurface(tiltedPlane('north-east-facing', -0.05, 0.05), spacing, 5),
      sampleSurface(paraboloid('dome', 4, 60), spacing, 5),
    ],
  };
}

write('testdata/geodesy/spherical.json', sphericalFixture());
write('testdata/geodesy/geodesic.json', geodesicFixture());
write('testdata/tiling/tiles.json', tileFixture());
write('testdata/encoding/polylines.json', polylineFixture());
write('testdata/raster/surfaces.json', surfaceFixture());
