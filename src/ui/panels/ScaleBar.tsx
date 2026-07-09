import type { Viewport } from '../../engine/viewport/camera.js';
import { scaleBar, scaleLabel, type UnitSystem } from '../scalebar.js';

export interface ScaleBarProps {
  readonly viewport: Viewport;
  readonly maxPixels?: number;
  readonly system?: UnitSystem;
}

/**
 * The bar and the ratio beneath it.
 *
 * The bar is measured at the row it is drawn on rather than at the centre of the
 * map, because Mercator's scale grows with latitude and a tall window over
 * Norway is several percent out between its middle and its foot.
 */
export function ScaleBar({ viewport, maxPixels = 120, system = 'metric' }: ScaleBarProps) {
  const y = Math.max(0, viewport.height - 24);
  const bar = scaleBar(viewport, maxPixels, { system, y });
  return (
    <div className="scale-bar" aria-label={`Scale, ${bar.label}`}>
      <div className="scale-bar-rule" style={{ width: `${bar.pixels.toFixed(1)}px` }} />
      <span className="scale-bar-label">{bar.label}</span>
      <span className="scale-bar-ratio">{scaleLabel(viewport, y)}</span>
    </div>
  );
}
