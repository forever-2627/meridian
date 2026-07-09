import { useEffect, useRef } from 'react';
import type { Feature } from '../engine/format/geometry.js';
import type { Layer } from '../engine/style/layer.js';
import type { Viewport } from '../engine/viewport/camera.js';
import { backingSize, paintScene, type Painter } from './render/paint.js';
import { buildScene } from './render/scene.js';

export interface MapCanvasProps {
  readonly viewport: Viewport;
  readonly features: readonly Feature[];
  readonly layers: readonly Layer[];
}

/**
 * The canvas the map is drawn on.
 *
 * It holds no state and computes nothing: it builds a scene from what it was
 * given, sizes its backing store, and hands both to the painter. Every decision
 * about what a frame contains was made before this ran, which is why none of it
 * needs a browser to test.
 */
export function MapCanvas({ viewport, features, layers }: MapCanvasProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const element = canvas.current;
    if (element === null) return;
    const context = element.getContext('2d');
    if (context === null) return;

    const ratio = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const backing = backingSize(viewport.width, viewport.height, ratio);
    // Assigning either of these clears the canvas, so they are set only when
    // they have actually changed: a resize on every frame would blank the map
    // between paints and show as a flicker at every pan.
    if (element.width !== backing.width) element.width = backing.width;
    if (element.height !== backing.height) element.height = backing.height;

    paintScene(context as unknown as Painter, buildScene(features, layers, viewport), ratio);
  }, [features, layers, viewport]);

  return (
    <canvas
      ref={canvas}
      className="map-canvas"
      style={{ width: `${viewport.width}px`, height: `${viewport.height}px` }}
      aria-hidden="true"
    />
  );
}
