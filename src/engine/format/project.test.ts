import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { planeBox } from '../geometry/polygon.js';
import { vec2 } from '../geometry/vector.js';
import { projectionByName } from '../projection/registry.js';
import { geometry, positionCount, type Geometry } from './geometry.js';
import { parseWKT } from './wkt.js';
import {
  clipPlaneGeometry,
  planeBoundsOf,
  planePositionsOf,
  projectGeometry,
  simplifyPlaneGeometry,
  unprojectGeometry,
  type PlaneGeometry,
} from './project.js';

const web = projectionByName('EPSG:3857');

const SQUARE = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [0, 0],
];

describe('projectGeometry', () => {
  it('puts a point on the plane', () => {
    const value = projectGeometry(geometry('Point', [0, 0]), web);
    expect(value.type).toBe('Point');
    expect(planePositionsOf(value)[0]?.x).toBeCloseTo(0, 6);
    expect(planePositionsOf(value)[0]?.y).toBeCloseTo(0, 6);
  });

  it('keeps the count and the structure of every type', () => {
    for (const text of [
      'POINT (10 20)',
      'LINESTRING (10 20, 30 40)',
      'POLYGON ((0 0, 1 0, 1 1, 0 1, 0 0))',
      'MULTIPOINT (1 2, 3 4)',
      'MULTILINESTRING ((1 2, 3 4), (5 6, 7 8))',
      'MULTIPOLYGON (((0 0, 1 0, 1 1, 0 0)))',
      'GEOMETRYCOLLECTION (POINT (1 2), LINESTRING (3 4, 5 6))',
    ]) {
      const source = parseWKT(text);
      const projected = projectGeometry(source, web);
      expect(projected.type).toBe(source.type);
      expect(planePositionsOf(projected)).toHaveLength(positionCount(source));
    }
  });

  it('comes back where it started', () => {
    const source = geometry('LineString', [
      [-30.5, 12.25],
      [17, -45.75],
      [140, 60],
    ]);
    const back = unprojectGeometry(projectGeometry(source, web), web);
    const there = (value: Geometry): number[][] =>
      value.type === 'LineString' ? value.coordinates.map((p) => [p[0], p[1]]) : [];
    const original = there(source);
    there(back).forEach((position, i) => {
      expect(position[0]).toBeCloseTo(original[i]?.[0] as number, 8);
      expect(position[1]).toBeCloseTo(original[i]?.[1] as number, 8);
    });
  });

  it('drops elevation, which a projection says nothing about', () => {
    const back = unprojectGeometry(projectGeometry(geometry('Point', [10, 20, 500]), web), web);
    expect((back as { coordinates: readonly number[] }).coordinates).toHaveLength(2);
  });

  it('grows eastward and northward on the plane', () => {
    const east = planePositionsOf(projectGeometry(geometry('Point', [10, 0]), web))[0];
    const west = planePositionsOf(projectGeometry(geometry('Point', [-10, 0]), web))[0];
    const north = planePositionsOf(projectGeometry(geometry('Point', [0, 10]), web))[0];
    expect(east?.x).toBeGreaterThan(west?.x as number);
    expect(north?.y).toBeGreaterThan(0);
  });

  it('refuses a position the projection cannot take', () => {
    try {
      projectGeometry(geometry('Point', [0, 89.9]), web);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'PROJECTION_DOMAIN')).toBe(true);
    }
  });

  it('reaches into a nested collection', () => {
    const source = parseWKT('GEOMETRYCOLLECTION (GEOMETRYCOLLECTION (POINT (1 2)))');
    expect(planePositionsOf(projectGeometry(source, web))).toHaveLength(1);
  });

  it('handles an empty geometry', () => {
    expect(planePositionsOf(projectGeometry(geometry('Point', []), web))).toEqual([]);
  });
});

describe('simplifyPlaneGeometry', () => {
  const wiggly: PlaneGeometry = {
    type: 'LineString',
    coordinates: Array.from({ length: 200 }, (_, i) => vec2(i, i % 2 === 0 ? 0 : 0.1)),
  };

  it('drops detail finer than the tolerance', () => {
    const simplified = simplifyPlaneGeometry(wiggly, 1);
    expect(planePositionsOf(simplified).length).toBeLessThan(10);
  });

  it('keeps the ends', () => {
    const simplified = simplifyPlaneGeometry(wiggly, 1);
    const points = planePositionsOf(simplified);
    expect(points[0]).toEqual(vec2(0, 0));
    expect(points[points.length - 1]?.x).toBe(199);
  });

  it('changes nothing at a tolerance of zero', () => {
    expect(planePositionsOf(simplifyPlaneGeometry(wiggly, 0))).toHaveLength(200);
  });

  it('leaves points alone at any tolerance', () => {
    // There is no detail in a point to drop, and a tolerance big enough to
    // merge two of them would be deciding they are the same feature.
    const points: PlaneGeometry = {
      type: 'MultiPoint',
      coordinates: [vec2(0, 0), vec2(0.001, 0), vec2(1000, 1000)],
    };
    expect(simplifyPlaneGeometry(points, 5000)).toBe(points);
  });

  it('keeps a ring closed', () => {
    // Closed by repeating the first point rather than by coming back round to
    // the same angle, which lands a hair off and is not the same point.
    const circle = Array.from({ length: 59 }, (_, i) => {
      const angle = (i / 59) * Math.PI * 2;
      return vec2(Math.cos(angle) * 100, Math.sin(angle) * 100);
    });
    const ring: PlaneGeometry = {
      type: 'Polygon',
      coordinates: [[...circle, circle[0] as ReturnType<typeof vec2>]],
    };
    const simplified = simplifyPlaneGeometry(ring, 20) as {
      coordinates: readonly (readonly ReturnType<typeof vec2>[])[];
    };
    const points = simplified.coordinates[0] as readonly ReturnType<typeof vec2>[];
    expect(points[0]).toEqual(points[points.length - 1]);
  });

  it('reaches into a collection', () => {
    const collection: PlaneGeometry = { type: 'GeometryCollection', geometries: [wiggly] };
    expect(planePositionsOf(simplifyPlaneGeometry(collection, 1)).length).toBeLessThan(10);
  });

  it('refuses a tolerance that is not a distance', () => {
    for (const bad of [-1, Number.NaN, Infinity]) {
      try {
        simplifyPlaneGeometry(wiggly, bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('clipPlaneGeometry', () => {
  const box = planeBox(0, 0, 10, 10);

  it('keeps what is inside and drops what is not', () => {
    const points: PlaneGeometry = {
      type: 'MultiPoint',
      coordinates: [vec2(5, 5), vec2(-1, 5), vec2(9.9, 0.1)],
    };
    expect(planePositionsOf(clipPlaneGeometry(points, box) as PlaneGeometry)).toHaveLength(2);
  });

  it('returns null when nothing survives', () => {
    const away: PlaneGeometry = { type: 'Point', coordinates: [vec2(100, 100)] };
    expect(clipPlaneGeometry(away, box)).toBeNull();
  });

  it('widens a line the box cuts into pieces', () => {
    // A box can cut one line into several, and keeping only the longest piece
    // would quietly delete road.
    const line: PlaneGeometry = {
      type: 'LineString',
      coordinates: [vec2(-5, 5), vec2(2, 5), vec2(2, -5), vec2(8, -5), vec2(8, 5), vec2(15, 5)],
    };
    const clipped = clipPlaneGeometry(line, box);
    expect(clipped?.type).toBe('MultiLineString');
    expect((clipped as { coordinates: readonly unknown[] }).coordinates.length).toBeGreaterThan(1);
  });

  it('keeps a line whole when the box does not cut it', () => {
    const line: PlaneGeometry = { type: 'LineString', coordinates: [vec2(1, 1), vec2(9, 9)] };
    expect(clipPlaneGeometry(line, box)?.type).toBe('LineString');
  });

  it('cuts a polygon to the box', () => {
    const polygon: PlaneGeometry = {
      type: 'Polygon',
      coordinates: [[vec2(-5, -5), vec2(5, -5), vec2(5, 5), vec2(-5, 5), vec2(-5, -5)]],
    };
    const clipped = clipPlaneGeometry(polygon, box) as PlaneGeometry;
    const bounds = planeBoundsOf(clipped);
    expect(bounds?.minX).toBeGreaterThanOrEqual(0);
    expect(bounds?.minY).toBeGreaterThanOrEqual(0);
    expect(bounds?.maxX).toBeLessThanOrEqual(5);
  });

  it('gives back a closed ring, whatever the geometry package hands it', () => {
    // The two halves disagree on purpose: rings are stored open there and
    // closed here. A ring that came back open would read as a line downstream.
    const polygon: PlaneGeometry = {
      type: 'Polygon',
      coordinates: [[vec2(-5, -5), vec2(5, -5), vec2(5, 5), vec2(-5, 5), vec2(-5, -5)]],
    };
    const clipped = clipPlaneGeometry(polygon, box) as {
      coordinates: readonly (readonly ReturnType<typeof vec2>[])[];
    };
    const ring = clipped.coordinates[0] as readonly ReturnType<typeof vec2>[];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring.length).toBeGreaterThan(3);
  });

  it('takes a hole away with the exterior that held it', () => {
    // A hole surviving its own exterior is a shape with nothing to be a hole
    // in, and downstream would read it as a solid.
    const polygon: PlaneGeometry = {
      type: 'Polygon',
      coordinates: [
        [vec2(100, 100), vec2(200, 100), vec2(200, 200), vec2(100, 100)],
        [vec2(120, 120), vec2(160, 120), vec2(160, 160), vec2(120, 120)],
      ],
    };
    expect(clipPlaneGeometry(polygon, box)).toBeNull();
  });

  it('drops the polygons of a multi polygon that miss', () => {
    const value: PlaneGeometry = {
      type: 'MultiPolygon',
      coordinates: [
        [[vec2(1, 1), vec2(4, 1), vec2(4, 4), vec2(1, 1)]],
        [[vec2(100, 100), vec2(140, 100), vec2(140, 140), vec2(100, 100)]],
      ],
    };
    const clipped = clipPlaneGeometry(value, box) as { coordinates: readonly unknown[] };
    expect(clipped.coordinates).toHaveLength(1);
  });

  it('drops the members of a collection that miss', () => {
    const value: PlaneGeometry = {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', coordinates: [vec2(5, 5)] },
        { type: 'Point', coordinates: [vec2(500, 500)] },
      ],
    };
    const clipped = clipPlaneGeometry(value, box) as { geometries: readonly unknown[] };
    expect(clipped.geometries).toHaveLength(1);
  });
});

describe('planeBoundsOf', () => {
  it('bounds what it holds', () => {
    const value = projectGeometry(geometry('Polygon', [SQUARE]), web);
    const bounds = planeBoundsOf(value);
    expect(bounds?.minX).toBeCloseTo(0, 6);
    expect(bounds?.maxX).toBeGreaterThan(100000);
  });

  it('is null for a geometry holding nothing', () => {
    expect(planeBoundsOf({ type: 'Point', coordinates: [] })).toBeNull();
  });
});
