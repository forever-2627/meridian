import { require_ } from '../core/errors.js';
import { latLng, type LatLng } from '../geodesy/types.js';

/**
 * A point offered for clustering, and what it is worth.
 *
 * The weight is the point's own, defaulting to one when it is left out.
 * Clustering ten stops that serve one passenger each is not the same thing as
 * clustering one stop that serves ten, and a count that has forgotten the
 * difference cannot be scaled by.
 */
export interface WeightedPoint<T = unknown> {
  readonly position: LatLng;
  readonly weight?: number;
  readonly value?: T;
}

/** A point with its weight settled, which is what the arithmetic works on. */
export interface SettledPoint<T = unknown> {
  readonly position: LatLng;
  readonly weight: number;
  readonly value: T | undefined;
  /** Where this point sat in the list it was given in, kept so order survives. */
  readonly index: number;
}

/** Build a weighted point, checking the weight is a number worth summing. */
export function weightedPoint<T>(
  position: LatLng,
  weight = 1,
  value?: T,
): Required<Pick<WeightedPoint<T>, 'position' | 'weight'>> & { value: T | undefined } {
  require_(
    Number.isFinite(weight) && weight >= 0,
    'MALFORMED_INPUT',
    'a weight must be finite and not negative',
    { weight },
  );
  return { position, weight, value };
}

/**
 * Settle a list of points, filling in the default weight and keeping the index.
 *
 * The index is what makes the whole package deterministic. Points that fall in
 * one cell come back in the order they were given, whatever order the cells were
 * filled in, so two runs over the same input are the same run.
 */
export function settlePoints<T>(points: readonly WeightedPoint<T>[]): SettledPoint<T>[] {
  require_(points.length > 0, 'EMPTY_GEOMETRY', 'there is nothing to cluster', {});
  return points.map((point, index) => {
    const weight = point.weight ?? 1;
    require_(
      Number.isFinite(weight) && weight >= 0,
      'MALFORMED_INPUT',
      'a weight must be finite and not negative',
      { index, weight },
    );
    require_(
      Number.isFinite(point.position.lon) && Number.isFinite(point.position.lat),
      'MALFORMED_INPUT',
      'a point position must be finite',
      { index },
    );
    return { position: point.position, weight, value: point.value, index };
  });
}

/** The total weight of a set of points. */
export function totalWeight<T>(points: readonly SettledPoint<T>[]): number {
  return points.reduce((sum, point) => sum + point.weight, 0);
}

/**
 * A geographic position built from a mean taken in world pixels.
 *
 * Kept here rather than inline so the one place a mean turns back into a
 * position is the one place the wrap is undone.
 */
export function positionFromMean(lon: number, lat: number): LatLng {
  return latLng(lon, lat);
}
