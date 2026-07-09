import type { Layer } from '../../engine/style/layer.js';
import { fadeOf, isHidden, type LayerState } from '../layers.js';

export interface LayerListProps {
  readonly layers: readonly Layer[];
  readonly state: LayerState;
  readonly onToggle: (id: string) => void;
  readonly onFade: (id: string, amount: number) => void;
}

/** A readable name for a layer, from its id. */
export function labelFor(layer: Layer): string {
  const words = layer.id.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The list of layers, with a switch and a fader for each.
 *
 * Listed in the style's own order, which is painting order: the first row is
 * drawn first and therefore sits underneath. Sorting the rows by name would be
 * friendlier to read and would break the one thing the list is actually good
 * for, which is seeing what is on top of what.
 */
export function LayerList({ layers, state, onToggle, onFade }: LayerListProps) {
  return (
    <section className="panel layer-list" aria-label="Layers">
      <h2>Layers</h2>
      <ul>
        {layers.map((layer) => {
          const shown = !isHidden(state, layer.id);
          return (
            <li key={layer.id}>
              <label>
                <input type="checkbox" checked={shown} onChange={() => onToggle(layer.id)} />
                <span className="layer-name">{labelFor(layer)}</span>
                <span className="layer-kind">{layer.kind}</span>
              </label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={fadeOf(state, layer.id)}
                disabled={!shown}
                aria-label={`${labelFor(layer)} opacity`}
                onChange={(event) => onFade(layer.id, Number(event.target.value))}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
