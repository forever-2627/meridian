import { latLng } from '../engine/geodesy/types.js';
import { MapCanvas } from './MapCanvas.js';
import { MapSurface } from './MapSurface.js';
import { SAMPLE_FEATURES, SAMPLE_LAYERS } from './sample.js';
import { useCamera } from './useCamera.js';

const START = {
  centre: latLng(-0.1276, 51.5072),
  zoom: 11,
  width: 800,
  height: 600,
};

/**
 * The viewer shell.
 *
 * It owns the camera and nothing else. The surface turns events into viewports
 * and the canvas turns viewports into marks; neither keeps a camera of its own,
 * so there is one place a frame's contents can come from. The panels arrive in
 * later work.
 */
export function App() {
  const camera = useCamera(START);
  const { viewport } = camera;

  return (
    <main className="viewer">
      <MapSurface
        viewport={viewport}
        onViewport={camera.set}
        onGestureStart={camera.halt}
        onResize={camera.resize}
      >
        <MapCanvas viewport={viewport} features={SAMPLE_FEATURES} layers={SAMPLE_LAYERS} />
        <div className="readout">
          <span>{viewport.centre.lat.toFixed(4)}°</span>
          <span>{viewport.centre.lon.toFixed(4)}°</span>
          <span>z{viewport.zoom.toFixed(2)}</span>
        </div>
      </MapSurface>
    </main>
  );
}
