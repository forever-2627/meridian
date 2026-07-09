import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { LatLng } from '../engine/geodesy/types.js';
import { screenPoint, type ScreenPoint, type Viewport } from '../engine/viewport/camera.js';
import {
  IDLE,
  doubleClickZoom,
  dragTo,
  keyPan,
  keyZoom,
  pinchTo,
  pointerDown,
  pointerUp,
  wheelZoom,
  type GestureState,
  type PointerTrack,
} from './gestures.js';
import { useElementSize } from './useElementSize.js';

/** What the surface needs to drive a camera. */
export interface MapSurfaceProps {
  readonly viewport: Viewport;
  readonly onViewport: (next: Viewport) => void;
  /** Called before a gesture changes anything, so a flight can be stopped. */
  readonly onGestureStart?: () => void;
  /** Whether two fingers may turn the map. Off by default: it is easy to do by accident. */
  readonly rotate?: boolean;
  readonly onResize?: (width: number, height: number) => void;
  /** Called with what is under the pointer, and with null when it leaves. */
  readonly onHover?: (at: LatLng | null) => void;
  readonly children?: ReactNode;
}

/**
 * The element the map is driven from.
 *
 * It draws nothing. Its whole job is to turn events into calls on the pure
 * gesture arithmetic and hand the result back, which is why there is no camera
 * state here: the surface is told what the viewport is on every render and never
 * remembers one of its own. Two sources of truth for a camera is how a viewer
 * ends up snapping back mid-drag.
 */
export function MapSurface({
  viewport,
  onViewport,
  onGestureStart,
  rotate = false,
  onResize,
  onHover,
  children,
}: MapSurfaceProps) {
  const host = useRef<HTMLDivElement | null>(null);
  const [gesture, setGesture] = useState<GestureState>(IDLE);
  const size = useElementSize(host);

  useEffect(() => {
    if (onResize !== undefined) onResize(size.width, size.height);
  }, [onResize, size.width, size.height]);

  /** Where an event happened, relative to the surface rather than the page. */
  const pointIn = useCallback((clientX: number, clientY: number): ScreenPoint => {
    const element = host.current;
    if (element === null) return screenPoint(clientX, clientY);
    const box = element.getBoundingClientRect();
    return screenPoint(clientX - box.left, clientY - box.top);
  }, []);

  const track = useCallback(
    (event: { pointerId: number; clientX: number; clientY: number }): PointerTrack => ({
      id: event.pointerId,
      at: pointIn(event.clientX, event.clientY),
    }),
    [pointIn],
  );

  const handleDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (onGestureStart !== undefined) onGestureStart();
      event.currentTarget.setPointerCapture(event.pointerId);
      setGesture((held) => pointerDown(held, viewport, track(event)));
    },
    [onGestureStart, track, viewport],
  );

  const handleMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (onHover !== undefined) onHover(viewport.unproject(pointIn(event.clientX, event.clientY)));
      if (gesture.start === null) return;
      const moved = track(event);
      const others = gesture.pointers.filter((pointer) => pointer.id !== moved.id);
      const pointers = [...others, moved].sort((a, b) => a.id - b.id);
      setGesture((held) => ({ ...held, pointers }));
      const next =
        pointers.length >= 2
          ? pinchTo(gesture, pointers.slice(0, 2), { rotate })
          : dragTo(gesture, moved);
      if (next !== null) onViewport(next);
    },
    [gesture, onHover, onViewport, pointIn, rotate, track, viewport],
  );

  const handleLeave = useCallback((): void => {
    if (onHover !== undefined) onHover(null);
  }, [onHover]);

  const handleUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      setGesture((held) => pointerUp(held, viewport, event.pointerId));
    },
    [viewport],
  );

  const handleKey = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>): void => {
      const next = keyPan(viewport, event.key) ?? keyZoom(viewport, event.key);
      if (next === null) return;
      event.preventDefault();
      if (onGestureStart !== undefined) onGestureStart();
      onViewport(next);
    },
    [onGestureStart, onViewport, viewport],
  );

  const handleDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>): void => {
      if (onGestureStart !== undefined) onGestureStart();
      onViewport(doubleClickZoom(viewport, pointIn(event.clientX, event.clientY), event.shiftKey));
    },
    [onGestureStart, onViewport, pointIn, viewport],
  );

  // The wheel listener is attached by hand because React's is passive, and a
  // passive listener cannot stop the page scrolling behind the map.
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (onGestureStart !== undefined) onGestureStart();
      onViewport(
        wheelZoom(viewport, pointIn(event.clientX, event.clientY), event.deltaY, {
          fine: event.deltaMode === 0,
        }),
      );
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [onGestureStart, onViewport, pointIn, viewport]);

  return (
    <div
      ref={host}
      className="map-surface"
      tabIndex={0}
      role="application"
      aria-label="Map"
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onPointerLeave={handleLeave}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKey}
    >
      {children}
    </div>
  );
}
