import { latLng } from '../engine/geodesy/types.js';
import { MapSurface } from './MapSurface.js';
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
 * Still thin, and deliberately so: it owns the camera and hands it to the
 * surface, and everything the surface does with it is arithmetic that lives
 * outside React. The layers, the canvas and the panels arrive in later work.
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
        <div className="readout">
          <span>{viewport.centre.lat.toFixed(4)}°</span>
          <span>{viewport.centre.lon.toFixed(4)}°</span>
          <span>z{viewport.zoom.toFixed(2)}</span>
        </div>
      </MapSurface>
    </main>
  );
}
