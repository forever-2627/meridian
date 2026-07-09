import type { LatLng } from '../../engine/geodesy/types.js';
import type { Viewport } from '../../engine/viewport/camera.js';

export interface ReadoutProps {
  readonly viewport: Viewport;
  /** Where the pointer is, when it is over the map. */
  readonly at?: LatLng | null;
}

/** Degrees to the four places a hand-held receiver quotes, about eleven metres. */
export const READOUT_PLACES = 4;

export function formatPosition(point: LatLng): string {
  const ns = point.lat >= 0 ? 'N' : 'S';
  const ew = point.lon >= 0 ? 'E' : 'W';
  return `${Math.abs(point.lat).toFixed(READOUT_PLACES)}° ${ns}  ${Math.abs(point.lon).toFixed(READOUT_PLACES)}° ${ew}`;
}

/**
 * Where the map is, and where the pointer is over it.
 *
 * The centre is shown when the pointer is elsewhere rather than the readout
 * going blank, so the row never changes height and the numbers never jump
 * sideways as the mouse leaves.
 */
export function Readout({ viewport, at = null }: ReadoutProps) {
  return (
    <div className="readout">
      <span className="readout-position">{formatPosition(at ?? viewport.centre)}</span>
      <span className="readout-zoom">z{viewport.zoom.toFixed(2)}</span>
      {viewport.bearing !== 0 ? (
        <span className="readout-bearing">{viewport.bearing.toFixed(0)}°</span>
      ) : null}
    </div>
  );
}
