import { EARTH_MEAN_RADIUS_M } from '../engine/core/constants.js';

/**
 * The viewer shell. It is deliberately thin: the camera, the layer stack and the
 * canvas surface arrive in later work, and everything they will need is computed
 * by the engine rather than here.
 */
export function App() {
  return (
    <main className="viewer">
      <h1>interactive-map</h1>
      <p>
        A map viewer over a dependency-free geospatial engine. Distances are reckoned on a sphere of
        radius {EARTH_MEAN_RADIUS_M.toFixed(0)} m unless a call asks for the ellipsoid.
      </p>
    </main>
  );
}
