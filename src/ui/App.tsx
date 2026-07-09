import { useCallback, useMemo, useState } from 'react';
import { latLng, type LatLng } from '../engine/geodesy/types.js';
import { MapCanvas } from './MapCanvas.js';
import { MapSurface } from './MapSurface.js';
import { ALL_SHOWN, applyLayerState, fadeLayer, toggleLayer, type LayerState } from './layers.js';
import { LayerList } from './panels/LayerList.js';
import { Readout } from './panels/Readout.js';
import { ScaleBar } from './panels/ScaleBar.js';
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
 * It owns the camera, what the reader has turned off, and where the pointer is,
 * and nothing else. The style handed to the canvas is derived rather than
 * stored: keeping an edited copy alongside the original is how a panel and a map
 * end up disagreeing about which layers exist.
 */
export function App() {
  const camera = useCamera(START);
  const { viewport } = camera;
  const [layerState, setLayerState] = useState<LayerState>(ALL_SHOWN);
  const [pointer, setPointer] = useState<LatLng | null>(null);

  const layers = useMemo(() => applyLayerState(SAMPLE_LAYERS, layerState), [layerState]);

  const onToggle = useCallback((id: string): void => {
    setLayerState((held) => toggleLayer(held, id));
  }, []);

  const onFade = useCallback((id: string, amount: number): void => {
    setLayerState((held) => fadeLayer(held, id, amount));
  }, []);

  return (
    <main className="viewer">
      <MapSurface
        viewport={viewport}
        onViewport={camera.set}
        onGestureStart={camera.halt}
        onResize={camera.resize}
        onHover={setPointer}
      >
        <MapCanvas viewport={viewport} features={SAMPLE_FEATURES} layers={layers} />
        <ScaleBar viewport={viewport} />
        <Readout viewport={viewport} at={pointer} />
      </MapSurface>
      <LayerList layers={SAMPLE_LAYERS} state={layerState} onToggle={onToggle} onFade={onFade} />
    </main>
  );
}
