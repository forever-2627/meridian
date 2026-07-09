/**
 * Independent derivations for the shipped fixtures.
 *
 * Nothing here imports the engine, and that is the whole point of the file. A
 * fixture written by running the code it is meant to check records whatever the
 * code did on the day it ran, agrees with it forever, and notices nothing. Each
 * value below is worked out from the definition instead, by a different route
 * from the one the engine takes, so the two agreeing is evidence.
 *
 * Where a closed form would just be the engine's own formula written twice, the
 * value is integrated numerically instead.
 */

/**
 * The sphere the project measures on.
 *
 * Shared with the engine deliberately. The radius is an input to both sides and
 * two different ones would make every comparison a comparison of constants; it
 * is the route from the inputs to the answer that has to differ.
 */
export const EARTH_MEAN_RADIUS_M = 6371007.181;
export const WGS84_A = 6378137;
export const WGS84_F = 1 / 298.257223563;

const RAD = Math.PI / 180;

export interface Point {
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
}

/**
 * Great-circle distance through the chord.
 *
 * The engine uses the haversine form. This goes the other way round: the two
 * points are turned into vectors on the unit sphere, the straight-line chord
 * between them is measured, and the arc is recovered from the chord by
 * `2·asin(c/2)`. The two forms are equal in exact arithmetic and lose precision
 * in different places, so agreement to a millimetre is not a shared mistake.
 */
export function chordDistance(a: Point, b: Point, radius = EARTH_MEAN_RADIUS_M): number {
  const [ax, ay, az] = unitVector(a);
  const [bx, by, bz] = unitVector(b);
  const chord = Math.hypot(ax - bx, ay - by, az - bz);
  return 2 * Math.asin(Math.min(1, chord / 2)) * radius;
}

function unitVector(p: Point): [number, number, number] {
  const phi = p.lat * RAD;
  const lambda = p.lon * RAD;
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
}

/**
 * Initial bearing, taken as the limit of a finite difference.
 *
 * Walk a short way along the great circle from the start and read off the
 * direction of the step in the local tangent plane, with the east component
 * shortened by the cosine of the latitude. That is the definition of a bearing
 * rather than the standard formula for one.
 *
 * A step of any size answers slightly late, since the bearing turns as the
 * great circle is followed, and the lateness is proportional to the step. Two
 * steps, one twice the other, are enough to cancel it: `2·b(t) − b(2t)` removes
 * the term that is linear in the step and leaves an error a thousand times
 * smaller, which is the difference between agreeing with a closed form to five
 * decimal places and agreeing to nine.
 */
export function steppedBearing(a: Point, b: Point): number {
  const near = rawStepBearing(a, b, 1e-7);
  const far = rawStepBearing(a, b, 2e-7);
  // Extrapolate through the shorter step, working in the signed difference so
  // a pair straddling due north does not average to due south.
  const angle = near + wrapSigned(near - far);
  return (angle + 360) % 360;
}

function rawStepBearing(a: Point, b: Point, t: number): number {
  const step = interpolateOnSphere(a, b, t);
  const dLat = step.lat - a.lat;
  const dLon = wrapSigned(step.lon - a.lon) * Math.cos(a.lat * RAD);
  return Math.atan2(dLon, dLat) / RAD;
}

/** An angle in degrees folded into the half-open turn from -180 to 180. */
export function wrapSigned(degrees: number): number {
  return ((((degrees + 180) % 360) + 360) % 360) - 180;
}

/** A point a fraction of the way along the great circle, by spherical slerp. */
export function interpolateOnSphere(a: Point, b: Point, t: number): { lon: number; lat: number } {
  const va = unitVector(a);
  const vb = unitVector(b);
  const dot = Math.min(1, Math.max(-1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  if (omega === 0) return { lon: a.lon, lat: a.lat };
  const wa = Math.sin((1 - t) * omega) / Math.sin(omega);
  const wb = Math.sin(t * omega) / Math.sin(omega);
  const x = va[0] * wa + vb[0] * wb;
  const y = va[1] * wa + vb[1] * wb;
  const z = va[2] * wa + vb[2] * wb;
  return { lon: Math.atan2(y, x) / RAD, lat: Math.atan2(z, Math.hypot(x, y)) / RAD };
}

/**
 * The length of a meridian arc on the WGS84 ellipsoid, by Simpson's rule.
 *
 * The engine reaches this through a series expansion, and a geodesic that runs
 * along a meridian is one of the two cases where the answer is an ordinary
 * integral: the meridional radius of curvature integrated over latitude. A
 * thousand panels puts the truncation error far below the rounding of the
 * additions themselves, so the two disagreeing is the series being wrong
 * rather than the integral being coarse.
 */
export function meridianArc(latA: number, latB: number, panels = 1000): number {
  const e2 = WGS84_F * (2 - WGS84_F);
  const radius = (phi: number): number => {
    const s = Math.sin(phi);
    return (WGS84_A * (1 - e2)) / Math.pow(1 - e2 * s * s, 1.5);
  };
  const from = Math.min(latA, latB) * RAD;
  const to = Math.max(latA, latB) * RAD;
  const width = (to - from) / panels;
  let total = radius(from) + radius(to);
  for (let i = 1; i < panels; i += 1) {
    total += radius(from + i * width) * (i % 2 === 0 ? 2 : 4);
  }
  return (total * width) / 3;
}

/**
 * The length of a stretch of the equator, which is the other exact case.
 *
 * A geodesic along the equator is a circle of the semi-major axis, so its
 * length is the axis times the angle and needs no integration at all. The angle
 * is the short way round: a pair either side of the antimeridian is twenty
 * degrees apart, not three hundred and forty, and taking the arithmetic
 * difference gives the long way round every time.
 */
export function equatorArc(lonA: number, lonB: number): number {
  return Math.abs(wrapSigned(lonB - lonA)) * RAD * WGS84_A;
}

/** The web-mercator y of a latitude, from the definition of the projection. */
export function mercatorY(lat: number): number {
  return Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
}

/** The latitude a web-mercator y came from, by inverting that definition. */
export function mercatorLat(y: number): number {
  return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD;
}

/**
 * The geographic bounds of a slippy tile, straight from the tiling scheme.
 *
 * The scheme says the world spans 2^z tiles in each direction, longitude
 * linearly and latitude linearly in mercator y measured downward from the top,
 * so this is four lines of arithmetic rather than a second implementation of
 * the engine's plane and pyramid machinery.
 */
export function tileEdges(
  x: number,
  y: number,
  z: number,
): { west: number; south: number; east: number; north: number } {
  const side = 2 ** z;
  const west = (x / side) * 360 - 180;
  const east = ((x + 1) / side) * 360 - 180;
  const north = mercatorLat(Math.PI * (1 - (2 * y) / side));
  const south = mercatorLat(Math.PI * (1 - (2 * (y + 1)) / side));
  return { west, south, east, north };
}

/**
 * Encode a path as a polyline, by the published algorithm.
 *
 * Written from the description of the format rather than from the engine's
 * encoder: each ordinate is rounded to the precision, differenced against the
 * one before it, doubled and complemented if negative, then emitted five bits
 * at a time with a continuation bit and an offset of 63.
 */
export function encodePath(path: readonly (readonly [number, number])[], precision = 5): string {
  const factor = 10 ** precision;
  let previousLat = 0;
  let previousLon = 0;
  let out = '';
  for (const [lon, lat] of path) {
    const scaledLat = Math.round(lat * factor);
    const scaledLon = Math.round(lon * factor);
    out += encodeSigned(scaledLat - previousLat) + encodeSigned(scaledLon - previousLon);
    previousLat = scaledLat;
    previousLon = scaledLon;
  }
  return out;
}

function encodeSigned(value: number): string {
  let bits = value < 0 ? ~(value << 1) : value << 1;
  let out = '';
  while (bits >= 0x20) {
    out += String.fromCharCode((0x20 | (bits & 0x1f)) + 63);
    bits >>>= 5;
  }
  return out + String.fromCharCode(bits + 63);
}

/** A surface whose slope and aspect are known before any grid is sampled. */
export interface AnalyticSurface {
  readonly name: string;
  /** Height in metres at a point measured in metres east and north of a corner. */
  height(east: number, north: number): number;
  /** The partial derivatives at that point, per metre. */
  gradient(east: number, north: number): { readonly dzdEast: number; readonly dzdNorth: number };
}

/**
 * A tilted plane, the one surface where slope and aspect are the same
 * everywhere and can be stated rather than computed.
 */
export function tiltedPlane(name: string, riseEast: number, riseNorth: number): AnalyticSurface {
  return {
    name,
    height: (east, north) => 100 + riseEast * east + riseNorth * north,
    gradient: () => ({ dzdEast: riseEast, dzdNorth: riseNorth }),
  };
}

/** A paraboloid, whose gradient turns with position and is still exact. */
export function paraboloid(name: string, curvature: number, centre: number): AnalyticSurface {
  return {
    name,
    height: (east, north) =>
      500 - curvature * ((east - centre) ** 2 + (north - centre) ** 2) * 1e-6,
    gradient: (east, north) => ({
      dzdEast: -2 * curvature * (east - centre) * 1e-6,
      dzdNorth: -2 * curvature * (north - centre) * 1e-6,
    }),
  };
}

/** Slope in degrees from the two partial derivatives, by definition. */
export function slopeDegrees(dzdEast: number, dzdNorth: number): number {
  return Math.atan(Math.hypot(dzdEast, dzdNorth)) / RAD;
}

/**
 * Aspect as a bearing, the direction the surface faces.
 *
 * The surface faces downhill, so the direction is that of the negated gradient,
 * and a bearing is measured clockwise from north: `atan2(east, north)` of the
 * downhill vector, folded into a full turn.
 */
export function aspectDegrees(dzdEast: number, dzdNorth: number): number | null {
  if (dzdEast === 0 && dzdNorth === 0) return null;
  const angle = Math.atan2(-dzdEast, -dzdNorth) / RAD;
  return (angle + 360) % 360;
}
