import { describe, expect, it } from 'vitest';
import { tile } from '../tiling/tile.js';
import {
  PLACEHOLDERS,
  checkTemplate,
  expandTemplate,
  keyFor,
  placeholdersIn,
  rowFor,
  sourceServes,
  subdomainFor,
  tileSource,
  urlFor,
} from './template.js';

describe('placeholdersIn', () => {
  it('lists what a template uses, once each and in order', () => {
    expect(placeholdersIn('https://h/{z}/{x}/{y}.png?v={z}')).toEqual(['z', 'x', 'y']);
  });

  it('finds nothing in a template with no placeholders', () => {
    expect(placeholdersIn('https://h/tile.png')).toEqual([]);
  });
});

describe('checkTemplate', () => {
  it('accepts the two ways of addressing a tile', () => {
    expect(() => checkTemplate('https://h/{z}/{x}/{y}.png')).not.toThrow();
    expect(() => checkTemplate('https://h/{quadkey}.png')).not.toThrow();
  });

  it('refuses a template that addresses no tile', () => {
    expect(() => checkTemplate('https://h/tile.png')).toThrow(/address a tile/);
    expect(() => checkTemplate('https://h/{z}/{x}.png')).toThrow(/address a tile/);
  });

  it('refuses a placeholder it does not know', () => {
    expect(() => checkTemplate('https://h/{z}/{x}/{y}/{bbox}.png')).toThrow(/unknown placeholder/);
  });

  it('refuses an empty template', () => {
    expect(() => checkTemplate('')).toThrow(/non-empty/);
  });

  it('knows only the placeholders it lists', () => {
    for (const name of PLACEHOLDERS) {
      expect(() => checkTemplate(`https://h/{z}/{x}/{y}?p={${name}}`)).not.toThrow();
    }
  });
});

describe('subdomainFor', () => {
  it('sends one tile to one host, every time', () => {
    const hosts = ['a', 'b', 'c'];
    const t = tile(5, 9, 4);
    const first = subdomainFor(t, hosts);
    for (let i = 0; i < 20; i += 1) expect(subdomainFor(t, hosts)).toBe(first);
  });

  it('spreads neighbouring tiles between hosts', () => {
    const hosts = ['a', 'b', 'c'];
    const chosen = new Set<string>();
    for (let x = 0; x < 6; x += 1) chosen.add(subdomainFor(tile(x, 0, 4), hosts));
    expect(chosen.size).toBe(3);
  });

  it('refuses a template with nowhere to send a request', () => {
    expect(() => subdomainFor(tile(0, 0, 0), [])).toThrow(/host/);
  });
});

describe('rowFor', () => {
  it('counts from the north by default', () => {
    expect(rowFor(tile(0, 1, 2), false)).toBe(1);
  });

  it('counts from the south when asked', () => {
    expect(rowFor(tile(0, 1, 2), true)).toBe(2);
    expect(rowFor(tile(0, 0, 3), true)).toBe(7);
  });

  it('agrees with itself either way at the middle of an even zoom', () => {
    // The row either side of the equator swaps, which is why a flipped map
    // survives a glance at a world view and fails everywhere else.
    expect(rowFor(tile(0, 1, 1), true)).toBe(0);
    expect(rowFor(tile(0, 0, 1), true)).toBe(1);
  });
});

describe('expandTemplate', () => {
  it('fills in the coordinates', () => {
    expect(expandTemplate('https://h/{z}/{x}/{y}.png', tile(3, 5, 4))).toBe('https://h/4/3/5.png');
  });

  it('fills in a quadkey', () => {
    expect(expandTemplate('https://h/{quadkey}.jpg', tile(3, 5, 3))).toBe('https://h/213.jpg');
  });

  it('fills in the row from the south when asked', () => {
    expect(expandTemplate('https://h/{z}/{x}/{y}.png', tile(3, 5, 4), { flipY: true })).toBe(
      'https://h/4/3/10.png',
    );
  });

  it('expands the dense-display marker to nothing on an ordinary one', () => {
    expect(expandTemplate('https://h/{z}/{x}/{y}{r}.png', tile(1, 1, 1))).toBe(
      'https://h/1/1/1.png',
    );
    expect(expandTemplate('https://h/{z}/{x}/{y}{r}.png', tile(1, 1, 1), { retina: '@2x' })).toBe(
      'https://h/1/1/1@2x.png',
    );
  });

  it('chooses a host', () => {
    const url = expandTemplate('https://{s}.h/{z}/{x}/{y}.png', tile(2, 3, 4), {
      subdomains: ['a', 'b'],
    });
    expect(url).toMatch(/^https:\/\/[ab]\.h\/4\/2\/3\.png$/);
  });
});

describe('tileSource', () => {
  const source = tileSource('base', 'https://h/{z}/{x}/{y}.png', { minZoom: 2, maxZoom: 14 });

  it('serves inside its range and not outside it', () => {
    expect(sourceServes(source, tile(0, 0, 2))).toBe(true);
    expect(sourceServes(source, tile(0, 0, 14))).toBe(true);
    expect(sourceServes(source, tile(0, 0, 1))).toBe(false);
    expect(sourceServes(source, tile(0, 0, 15))).toBe(false);
  });

  it('refuses to give a url for a zoom it does not serve', () => {
    expect(() => urlFor(source, tile(0, 0, 1))).toThrow(/does not serve/);
  });

  it('gives every source its own keys', () => {
    const other = tileSource('overlay', 'https://o/{z}/{x}/{y}.png');
    expect(keyFor(source, tile(1, 2, 3))).not.toBe(keyFor(other, tile(1, 2, 3)));
  });

  it('gives one tile of one source one key', () => {
    expect(keyFor(source, tile(1, 2, 3))).toBe(keyFor(source, tile(1, 2, 3)));
  });

  it('refuses a source with no id, an inverted range or no tile size', () => {
    expect(() => tileSource('', 'https://h/{z}/{x}/{y}.png')).toThrow(/id/);
    expect(() => tileSource('x', 'https://h/{z}/{x}/{y}.png', { minZoom: 10, maxZoom: 4 })).toThrow(
      /inverted/,
    );
    expect(() => tileSource('x', 'https://h/{z}/{x}/{y}.png', { tileSize: 0 })).toThrow(/positive/);
  });

  it('checks its template when it is built, not when it is used', () => {
    expect(() => tileSource('x', 'https://h/tile.png')).toThrow(/address a tile/);
  });
});
