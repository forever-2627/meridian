import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LatLng } from '../engine/geodesy/types.js';
import { Viewport, type ScreenPoint, type ViewportOptions } from '../engine/viewport/camera.js';
import { planFlight, suggestedDuration, type FlightOptions } from './animate.js';

/** What the camera hook hands back. */
export interface Camera {
  readonly viewport: Viewport;
  /** Replace the camera outright. Every gesture ends here. */
  set(next: Viewport): void;
  /** Move there over time, easing in and out. */
  flyTo(next: Viewport, options?: FlightOptions): void;
  /** Stop a flight where it is, which is what any gesture does to one. */
  halt(): void;
  /** Whether a flight is running. */
  readonly flying: boolean;
  /** Follow the container's size without moving the ground under the middle. */
  resize(width: number, height: number): void;
  panTo(centre: LatLng): void;
  zoomAround(anchor: ScreenPoint, zoom: number): void;
}

/**
 * Hold a camera, and fly it about.
 *
 * The viewport is the only piece of state. Everything a gesture computes is a
 * whole new viewport rather than a change to this one, so a gesture that turns
 * out to be cancelled is dropped rather than undone and a half-applied camera
 * cannot exist even for a frame.
 *
 * A flight is driven by the frame clock and cancelled by anything else touching
 * the camera. A viewer that let a gesture and a flight both write would fight
 * itself: the flight would drag the map back towards where it was going while
 * the user was still moving it.
 */
export function useCamera(initial: ViewportOptions): Camera {
  const [viewport, setViewport] = useState(() => new Viewport(initial));
  const [flying, setFlying] = useState(false);
  const frame = useRef<number | null>(null);

  const halt = useCallback(() => {
    if (frame.current !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(frame.current);
    }
    frame.current = null;
    setFlying(false);
  }, []);

  const set = useCallback(
    (next: Viewport) => {
      halt();
      setViewport(next);
    },
    [halt],
  );

  const flyTo = useCallback(
    (next: Viewport, options: FlightOptions = {}) => {
      halt();
      // No frame clock is not an error: it is a server render or a test, and
      // arriving instantly is the honest thing to do rather than never.
      if (typeof requestAnimationFrame === 'undefined') {
        setViewport(next);
        return;
      }
      setViewport((from) => {
        const flight = planFlight(from, next, {
          durationMs: options.durationMs ?? suggestedDuration(from, next),
          ...options,
        });
        const began = performance.now();
        const step = (): void => {
          const elapsed = performance.now() - began;
          setViewport(flight.at(elapsed));
          if (flight.done(elapsed)) {
            frame.current = null;
            setFlying(false);
            return;
          }
          frame.current = requestAnimationFrame(step);
        };
        frame.current = requestAnimationFrame(step);
        setFlying(true);
        return from;
      });
    },
    [halt],
  );

  useEffect(() => halt, [halt]);

  const resize = useCallback((width: number, height: number) => {
    // A container that has not been laid out yet reports zero, and a viewport
    // of no size is refused. Ignoring it leaves the last good camera in place
    // rather than throwing while the page is still settling.
    if (!(width > 0 && height > 0)) return;
    setViewport((held) =>
      held.width === width && held.height === height ? held : held.with({ width, height }),
    );
  }, []);

  const panTo = useCallback((centre: LatLng) => set(viewport.panTo(centre)), [set, viewport]);
  const zoomAround = useCallback(
    (anchor: ScreenPoint, zoom: number) => set(viewport.zoomAround(anchor, zoom)),
    [set, viewport],
  );

  return useMemo(
    () => ({ viewport, set, flyTo, halt, flying, resize, panTo, zoomAround }),
    [viewport, set, flyTo, halt, flying, resize, panTo, zoomAround],
  );
}
