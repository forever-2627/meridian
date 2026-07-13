import { useCallback, useMemo, useState } from 'react';
import type { Feature } from '../engine/format/geometry.js';
import { vec2 } from '../engine/geometry/vector.js';
import type { ScreenPoint, Viewport } from '../engine/viewport/camera.js';
import { indexFeatures, pickOne, type PickOptions } from './pick.js';

export interface Picking {
  readonly selected: Feature | null;
  readonly hovered: Feature | null;
  /** Try to select what is under a pixel; clears the selection on a miss. */
  readonly select: (at: ScreenPoint) => void;
  readonly hover: (at: ScreenPoint | null) => void;
  readonly clear: () => void;
}

/**
 * Hit testing against the features as they are currently drawn.
 *
 * The index is rebuilt whenever the camera moves, which is what the memo keys
 * on. That is deliberate: an index in ground coordinates would need the query
 * unprojected and a different notion of "within ten pixels" at every zoom, and
 * packing this one is a single sort of the boxes.
 */
export function usePicking(
  features: readonly Feature[],
  viewport: Viewport,
  options: PickOptions = {},
): Picking {
  const [selected, setSelected] = useState<Feature | null>(null);
  const [hovered, setHovered] = useState<Feature | null>(null);
  const index = useMemo(() => indexFeatures(features, viewport), [features, viewport]);
  const tolerance = options.tolerance;

  const at = useCallback(
    (point: ScreenPoint): Feature | null =>
      pickOne(index, viewport, vec2(point.x, point.y), tolerance === undefined ? {} : { tolerance })
        ?.feature ?? null,
    [index, tolerance, viewport],
  );

  const select = useCallback(
    (point: ScreenPoint): void => {
      setSelected(at(point));
    },
    [at],
  );

  const hover = useCallback(
    (point: ScreenPoint | null): void => {
      setHovered(point === null ? null : at(point));
    },
    [at],
  );

  const clear = useCallback((): void => {
    setSelected(null);
  }, []);

  return { selected, hovered, select, hover, clear };
}
