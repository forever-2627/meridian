/** Conversion and reference values shared by every engine package. */

/** Radians per degree. */
export const DEG_TO_RAD = Math.PI / 180;

/** Degrees per radian. */
export const RAD_TO_DEG = 180 / Math.PI;

/** Two pi, which appears in every angular normalisation. */
export const TAU = Math.PI * 2;

/**
 * Authalic (equal-area) mean radius of the GRS 80 ellipsoid, in metres.
 * Spherical distance and area helpers use this so that their answers agree with
 * the ellipsoidal ones to within the sphere's own error rather than adding a
 * second, avoidable discrepancy.
 */
export const EARTH_MEAN_RADIUS_M = 6371007.181;

/**
 * Half the circumference of the sphere of radius {@link EARTH_MEAN_RADIUS_M} at
 * the equator using the WGS 84 semi-major axis, in metres. This is the extent of
 * the Web Mercator plane in either direction from the origin.
 */
export const WEB_MERCATOR_EXTENT_M = 20037508.342789244;

/** Nominal edge length of a raster tile, in pixels. */
export const DEFAULT_TILE_SIZE_PX = 256;

/**
 * Ground resolution at zoom 0 for a 256 px tile, in metres per pixel at the
 * equator. Every zoom level halves it.
 */
export const ZOOM_0_RESOLUTION_M_PER_PX = (2 * WEB_MERCATOR_EXTENT_M) / DEFAULT_TILE_SIZE_PX;

/**
 * The latitude at which the Web Mercator plane becomes square. Beyond it the
 * projection is defined but unused, so tile schemes clamp here.
 */
export const WEB_MERCATOR_MAX_LATITUDE = 85.0511287798066;

/** Metres per international nautical mile. */
export const METRES_PER_NAUTICAL_MILE = 1852;

/** Metres per international statute mile. */
export const METRES_PER_STATUTE_MILE = 1609.344;

/** Metres per international foot. */
export const METRES_PER_FOOT = 0.3048;

/**
 * Standard pixel size assumed by OGC scale denominators, in metres. A scale of
 * 1:50000 means one screen pixel of this size covers 50000 of these on the
 * ground.
 */
export const OGC_PIXEL_SIZE_M = 0.00028;
