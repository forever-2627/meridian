import type { Feature } from '../../engine/format/geometry.js';
import { positionCount } from '../../engine/format/geometry.js';

export interface InspectorProps {
  readonly feature: Feature | null;
  readonly onClose: () => void;
}

/** A property value, written so a nested one does not print as an object. */
export function writeValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/** The rows to show for a feature, in the order the source gave them. */
export function rowsOf(feature: Feature): readonly (readonly [string, string])[] {
  return Object.entries(feature.properties).map(
    ([name, value]) => [name, writeValue(value)] as const,
  );
}

/** A one-line summary of what a feature is made of. */
export function summaryOf(feature: Feature): string {
  const geometry = feature.geometry;
  if (geometry === null) return 'no geometry';
  const count = positionCount(geometry);
  return `${geometry.type}, ${count} ${count === 1 ? 'position' : 'positions'}`;
}

/**
 * What was clicked on.
 *
 * Properties are listed in the order the source gave them rather than sorted.
 * A source's own order carries meaning that an alphabetical one destroys — the
 * name first, then the classification, then the rest — and a reader comparing
 * two features wants them laid out the same way, which insertion order already
 * gives.
 */
export function Inspector({ feature, onClose }: InspectorProps) {
  if (feature === null) {
    return (
      <section className="panel inspector" aria-label="Feature">
        <h2>Feature</h2>
        <p className="inspector-empty">Click the map to inspect a feature.</p>
      </section>
    );
  }
  const rows = rowsOf(feature);
  return (
    <section className="panel inspector" aria-label="Feature">
      <h2>Feature</h2>
      <button type="button" className="inspector-close" onClick={onClose}>
        Clear
      </button>
      <p className="inspector-summary">{summaryOf(feature)}</p>
      {rows.length === 0 ? (
        <p className="inspector-empty">No properties.</p>
      ) : (
        <dl>
          {rows.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
