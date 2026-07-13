import { useCallback, useMemo, useState } from 'react';
import { latLng, type LatLng } from '../engine/geodesy/types.js';
import type { ScreenPoint } from '../engine/viewport/camera.js';
import { MapCanvas } from './MapCanvas.js';
import { MapSurface } from './MapSurface.js';
import { ALL_SHOWN, applyLayerState, fadeLayer, toggleLayer, type LayerState } from './layers.js';
import { Inspector } from './panels/Inspector.js';
import { LayerList } from './panels/LayerList.js';
import { Readout } from './panels/Readout.js';
import { ScaleBar } from './panels/ScaleBar.js';
import { SAMPLE_FEATURES, SAMPLE_LAYERS } from './sample.js';
import { useCamera } from './useCamera.js';
import { usePicking } from './usePicking.js';

const START = {
  centre: latLng(-0.1276, 51.5072),
  zoom: 11,
  width: 800,
  height: 600,
};

/**
 * The viewer shell.
 *
 * It owns the camera, what the reader has turned off, and what is under the
 * pointer. The style handed to the canvas is derived rather than stored:
 * keeping an edited copy alongside the original is how a panel and a map end up
 * disagreeing about which layers exist.
 */
export function App() {
  const camera = useCamera(START);
  const { viewport } = camera;
  const [layerState, setLayerState] = useState<LayerState>(ALL_SHOWN);
  const [pointer, setPointer] = useState<LatLng | null>(null);
  const picking = usePicking(SAMPLE_FEATURES, viewport);

  const layers = useMemo(() => applyLayerState(SAMPLE_LAYERS, layerState), [layerState]);

  const onToggle = useCallback((id: string): void => {
    setLayerState((held) => toggleLayer(held, id));
  }, []);

  const onFade = useCallback((id: string, amount: number): void => {
    setLayerState((held) => fadeLayer(held, id, amount));
  }, []);

  const { hover } = picking;
  const onHover = useCallback(
    (at: ScreenPoint | null): void => {
      setPointer(at === null ? null : viewport.unproject(at));
      hover(at);
    },
    [hover, viewport],
  );

  return (
    <main className="viewer">
      <MapSurface
        viewport={viewport}
        onViewport={camera.set}
        onGestureStart={camera.halt}
        onResize={camera.resize}
        onHover={onHover}
        onPick={picking.select}
      >
        <MapCanvas viewport={viewport} features={SAMPLE_FEATURES} layers={layers} />
        <ScaleBar viewport={viewport} />
        <Readout viewport={viewport} at={pointer} />
      </MapSurface>
      <div className="panels">
        <LayerList layers={SAMPLE_LAYERS} state={layerState} onToggle={onToggle} onFade={onFade} />
        <Inspector feature={picking.selected} onClose={picking.clear} />
      </div>
    </main>
  );
}
