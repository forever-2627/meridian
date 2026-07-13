import { require_ } from '../core/errors.js';
import { tileToQuadkey } from '../tiling/quadkey.js';
import { assertZoom, gridSize, type Tile } from '../tiling/tile.js';

/** The placeholders a template may carry. */
export const PLACEHOLDERS: readonly string[] = Object.freeze(['x', 'y', 'z', 's', 'r', 'quadkey']);

export interface TemplateOptions {
  /** Hosts the `{s}` placeholder rotates between. */
  readonly subdomains?: readonly string[];
  /** What `{r}` expands to on a dense display. Empty on an ordinary one. */
  readonly retina?: string;
  /** Whether row numbers count from the south, as the older schemes do. */
  readonly flipY?: boolean;
}

const PLACEHOLDER = /\{([a-z]+)\}/g;

/** The placeholders a template actually uses, in the order they appear. */
export function placeholdersIn(template: string): readonly string[] {
  const found: string[] = [];
  for (const match of template.matchAll(PLACEHOLDER)) {
    const name = match[1] as string;
    if (!found.includes(name)) found.push(name);
  }
  return found;
}

/**
 * Check a template as far as it can be checked without a tile.
 *
 * A template must address a tile, which means either the three coordinates or a
 * quadkey. One that carries neither expands to the same string for every tile in
 * the pyramid, and the failure that follows is a map showing one image
 * everywhere rather than an error.
 */
export function checkTemplate(template: string): void {
  require_(
    typeof template === 'string' && template.length > 0,
    'MALFORMED_INPUT',
    'a template needs to be a non-empty string',
    { template },
  );
  const used = placeholdersIn(template);
  for (const name of used) {
    require_(PLACEHOLDERS.includes(name), 'MALFORMED_INPUT', 'unknown placeholder', {
      template,
      name,
    });
  }
  const addressed =
    used.includes('quadkey') || (used.includes('x') && used.includes('y') && used.includes('z'));
  require_(
    addressed,
    'MALFORMED_INPUT',
    'a template must address a tile, by x, y and z or by quadkey',
    { template, used },
  );
}

/**
 * Which host a tile goes to.
 *
 * Chosen from the tile rather than from a counter, so one tile always goes to
 * one host. Rotating by a counter spreads the load just as well and sends the
 * same tile somewhere different on every pan, which defeats the cache in front
 * of it — the request is served again from the network having already been
 * fetched twice.
 */
export function subdomainFor(t: Tile, subdomains: readonly string[]): string {
  require_(subdomains.length > 0, 'MALFORMED_INPUT', 'a template needs a host to send to', {
    subdomains,
  });
  const index = Math.abs(t.x + t.y) % subdomains.length;
  return subdomains[index] as string;
}

/**
 * The row number a scheme wants.
 *
 * Rows count from the north here, as they do everywhere else in this code. The
 * older schemes count from the south, and the two agree exactly at the equator
 * on an even zoom, which is how a flipped map survives a quick check and fails
 * everywhere else.
 */
export function rowFor(t: Tile, flipY: boolean): number {
  return flipY ? gridSize(t.z) - 1 - t.y : t.y;
}

/** Expand a template for one tile. */
export function expandTemplate(template: string, t: Tile, options: TemplateOptions = {}): string {
  checkTemplate(template);
  assertZoom(t.z);
  const subdomains = options.subdomains ?? [];
  const values: Readonly<Record<string, () => string>> = {
    x: () => String(t.x),
    y: () => String(rowFor(t, options.flipY ?? false)),
    z: () => String(t.z),
    s: () => subdomainFor(t, subdomains),
    r: () => options.retina ?? '',
    quadkey: () => tileToQuadkey(t),
  };
  return template.replace(PLACEHOLDER, (whole, name: string) => {
    const value = values[name];
    return value === undefined ? whole : value();
  });
}

/** A source: where its tiles come from and what it is allowed to serve. */
export interface TileSource {
  readonly id: string;
  readonly template: string;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly tileSize: number;
  readonly options: TemplateOptions;
}

export interface TileSourceOptions extends TemplateOptions {
  readonly minZoom?: number;
  readonly maxZoom?: number;
  readonly tileSize?: number;
}

export function tileSource(
  id: string,
  template: string,
  options: TileSourceOptions = {},
): TileSource {
  require_(typeof id === 'string' && id.length > 0, 'MALFORMED_INPUT', 'a source needs an id', {
    id,
  });
  checkTemplate(template);
  const minZoom = options.minZoom ?? 0;
  const maxZoom = options.maxZoom ?? 22;
  const tileSize = options.tileSize ?? 256;
  require_(
    Number.isInteger(minZoom) && Number.isInteger(maxZoom) && minZoom <= maxZoom,
    'INVALID_ZOOM',
    'a source needs a whole zoom range that is not inverted',
    { minZoom, maxZoom },
  );
  require_(
    Number.isFinite(tileSize) && tileSize > 0,
    'MALFORMED_INPUT',
    'a tile size is a positive number of pixels',
    { tileSize },
  );
  const templateOptions: TemplateOptions = {
    subdomains: options.subdomains ?? [],
    retina: options.retina ?? '',
    flipY: options.flipY ?? false,
  };
  return Object.freeze({
    id,
    template,
    minZoom,
    maxZoom,
    tileSize,
    options: Object.freeze(templateOptions),
  });
}

/** Whether a source will serve a tile at all. */
export function sourceServes(source: TileSource, t: Tile): boolean {
  return t.z >= source.minZoom && t.z <= source.maxZoom;
}

/** Where one tile of a source lives. */
export function urlFor(source: TileSource, t: Tile): string {
  require_(sourceServes(source, t), 'INVALID_ZOOM', 'this source does not serve that zoom', {
    id: source.id,
    z: t.z,
    minZoom: source.minZoom,
    maxZoom: source.maxZoom,
  });
  return expandTemplate(source.template, t, source.options);
}

/** The key a tile of a source is held under. Unique across sources. */
export function keyFor(source: TileSource, t: Tile): string {
  return `${source.id}/${t.z}/${t.x}/${t.y}`;
}
