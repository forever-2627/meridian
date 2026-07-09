import { require_ } from '../engine/core/errors.js';
import { metresToFeet, metresToMiles, toRadians } from '../engine/core/units.js';
import type { Viewport } from '../engine/viewport/camera.js';

/** Which family of units a bar is drawn in. */
export type UnitSystem = 'metric' | 'imperial';

/** A bar to draw: how long it is on the ground, on screen, and what to call it. */
export interface ScaleBar {
  readonly metres: number;
  readonly pixels: number;
  readonly label: string;
}

export interface ScaleBarOptions {
  readonly system?: UnitSystem;
  /**
   * The row of the screen the bar sits on. Defaults to the middle.
   *
   * It matters: Mercator's scale grows with latitude, so a bar measured at the
   * centre and drawn along the bottom of a tall view over Norway is wrong by
   * several percent. Measuring where it is actually drawn costs nothing.
   */
  readonly y?: number;
}

/**
 * The steps a bar is allowed to take, per decade.
 *
 * One, two and five, because those are the numbers whose subdivisions a reader
 * can do in their head: half of a 2 km bar is 1 km, a fifth of a 5 km bar is
 * 1 km, and a third of a 3 km bar is nothing anybody wants.
 */
export const NICE_STEPS: readonly number[] = Object.freeze([1, 2, 5]);

const FEET_IN_MILE = 5280;
const FEET_IN_METRE = metresToFeet(1);

/** The largest allowed step not exceeding a bound. */
export function niceBelow(bound: number): number {
  require_(
    Number.isFinite(bound) && bound > 0,
    'MALFORMED_INPUT',
    'a scale bar needs a positive bound to fit inside',
    { bound },
  );
  // The steps ascend and the first of them is the decade itself, which is at or
  // below the bound by construction, so there is always something to return.
  const decade = Math.pow(10, Math.floor(Math.log10(bound)));
  let best = decade;
  for (const step of NICE_STEPS) {
    const candidate = step * decade;
    if (candidate <= bound) best = candidate;
  }
  return best;
}

/**
 * Metres per pixel at a row of the display.
 *
 * The viewport reports its resolution at the equator, and Mercator stretches
 * everything by one over the cosine of the latitude. Using the equatorial figure
 * on a map of Scandinavia overstates every distance by about half again.
 */
export function groundResolution(viewport: Viewport, y = viewport.height / 2): number {
  const at = viewport.unproject({ x: viewport.width / 2, y });
  return viewport.resolution * Math.cos(toRadians(at.lat));
}

/** A distance written the way a map legend writes it. */
export function metricLabel(metres: number): string {
  if (metres >= 1000) {
    const km = metres / 1000;
    return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
  }
  return `${Math.round(metres)} m`;
}

/** The same, in feet below a mile and miles above it. */
export function imperialLabel(metres: number): string {
  const miles = metresToMiles(metres);
  if (miles >= 1) {
    return `${Number.isInteger(miles) ? miles : miles.toFixed(1)} mi`;
  }
  return `${Math.round(metresToFeet(metres))} ft`;
}

/** The nicest imperial distance at or below a bound, in metres. */
function niceImperial(metres: number): number {
  const feet = metresToFeet(metres);
  if (feet >= FEET_IN_MILE) {
    const miles = niceBelow(feet / FEET_IN_MILE);
    return (miles * FEET_IN_MILE) / FEET_IN_METRE;
  }
  return niceBelow(feet) / FEET_IN_METRE;
}

/**
 * The bar to draw for a viewport, no wider than the room it has been given.
 *
 * Rounded down to a step a reader can subdivide, never up: a bar that overflows
 * the space reserved for it is a layout bug, and one that is drawn shorter than
 * it claims is a lie about the map.
 */
export function scaleBar(
  viewport: Viewport,
  maxPixels: number,
  options: ScaleBarOptions = {},
): ScaleBar {
  require_(
    Number.isFinite(maxPixels) && maxPixels > 0,
    'MALFORMED_INPUT',
    'a scale bar needs a positive width to fit inside',
    { maxPixels },
  );
  const resolution = groundResolution(viewport, options.y ?? viewport.height / 2);
  const bound = resolution * maxPixels;
  const system = options.system ?? 'metric';
  const metres = system === 'imperial' ? niceImperial(bound) : niceBelow(bound);
  return {
    metres,
    pixels: metres / resolution,
    label: system === 'imperial' ? imperialLabel(metres) : metricLabel(metres),
  };
}

/**
 * The denominator of the printed scale, as in one to fifty thousand.
 *
 * It assumes the display's pixels are the size the standard says they are,
 * which almost none are. That is why the bar exists and the ratio is a
 * secondary readout: a bar stays true when the page is zoomed and a ratio does
 * not.
 */
export const CSS_PIXELS_PER_INCH = 96;

export function scaleDenominator(viewport: Viewport, y = viewport.height / 2): number {
  const metresPerPixel = groundResolution(viewport, y);
  const metresPerInch = 0.0254;
  return (metresPerPixel * CSS_PIXELS_PER_INCH) / metresPerInch;
}

/** That ratio, written the way it is printed on a map. */
export function scaleLabel(viewport: Viewport, y = viewport.height / 2): string {
  const denominator = Math.round(scaleDenominator(viewport, y));
  return `1 : ${denominator.toLocaleString('en-GB')}`;
}
