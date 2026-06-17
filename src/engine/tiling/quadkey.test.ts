import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  commonAncestorQuadkey,
  quadkeyChildren,
  quadkeyContains,
  quadkeyParent,
  quadkeyToTile,
  tileToQuadkey,
} from './quadkey.js';
import { sameTile, tile, tileChildren, tileContains, tileParent } from './tile.js';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('tileToQuadkey', () => {
  it('gives zoom 0 the empty quadkey, which is a real key', () => {
    expect(tileToQuadkey(tile(0, 0, 0))).toBe('');
  });

  it('has one digit per zoom level', () => {
    for (let z = 0; z <= 8; z += 1) {
      expect(tileToQuadkey(tile(0, 0, z)).length).toBe(z);
    }
  });

  it('numbers the quadrants north-west, north-east, south-west, south-east', () => {
    expect(tileToQuadkey(tile(0, 0, 1))).toBe('0');
    expect(tileToQuadkey(tile(1, 0, 1))).toBe('1');
    expect(tileToQuadkey(tile(0, 1, 1))).toBe('2');
    expect(tileToQuadkey(tile(1, 1, 1))).toBe('3');
  });

  it('uses only the digits 0 to 3', () => {
    const next = rng(17);
    for (let i = 0; i < 200; i += 1) {
      const z = Math.floor(next() * 15);
      const size = 2 ** z;
      const t = tile(Math.floor(next() * size), Math.floor(next() * size), z);
      expect(/^[0-3]*$/.test(tileToQuadkey(t))).toBe(true);
    }
  });
});

describe('quadkeyToTile', () => {
  it('round-trips every tile', () => {
    const next = rng(23);
    for (let i = 0; i < 400; i += 1) {
      const z = Math.floor(next() * 16);
      const size = 2 ** z;
      const t = tile(Math.floor(next() * size), Math.floor(next() * size), z);
      expect(sameTile(quadkeyToTile(tileToQuadkey(t)), t)).toBe(true);
    }
  });

  it('reads the empty string as the whole world', () => {
    expect(sameTile(quadkeyToTile(''), tile(0, 0, 0))).toBe(true);
  });

  it('refuses a string containing anything but 0 to 3', () => {
    for (const bad of ['4', '01a', '-1', '0 1']) {
      expect(() => quadkeyToTile(bad)).toThrow();
    }
    try {
      quadkeyToTile('4');
    } catch (err) {
      expect(isGeoError(err, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses a key deeper than the deepest zoom', () => {
    expect(() => quadkeyToTile('0'.repeat(31))).toThrow();
  });
});

describe('quadkeyContains', () => {
  it('decides containment by prefix, agreeing with the arithmetic version', () => {
    const next = rng(31);
    for (let i = 0; i < 300; i += 1) {
      const az = Math.floor(next() * 8);
      const dz = az + Math.floor(next() * 6);
      const aSize = 2 ** az;
      const dSize = 2 ** dz;
      const a = tile(Math.floor(next() * aSize), Math.floor(next() * aSize), az);
      const d = tile(Math.floor(next() * dSize), Math.floor(next() * dSize), dz);
      expect(quadkeyContains(tileToQuadkey(a), tileToQuadkey(d))).toBe(tileContains(a, d));
    }
  });

  it('says the empty key contains everything', () => {
    expect(quadkeyContains('', '0123')).toBe(true);
    expect(quadkeyContains('', '')).toBe(true);
  });

  it('says a key contains itself', () => {
    expect(quadkeyContains('0213', '0213')).toBe(true);
  });

  it('says a deeper key does not contain a shallower one', () => {
    expect(quadkeyContains('0213', '021')).toBe(false);
  });
});

describe('quadkey ancestry', () => {
  it('drops the last digit going up', () => {
    expect(quadkeyParent('0213')).toBe('021');
  });

  it('gives the empty key no parent', () => {
    expect(quadkeyParent('')).toBeNull();
  });

  it('agrees with the tile-level parent', () => {
    const next = rng(41);
    for (let i = 0; i < 200; i += 1) {
      const z = 1 + Math.floor(next() * 12);
      const size = 2 ** z;
      const t = tile(Math.floor(next() * size), Math.floor(next() * size), z);
      const viaQuadkey = quadkeyToTile(quadkeyParent(tileToQuadkey(t))!);
      expect(sameTile(viaQuadkey, tileParent(t)!)).toBe(true);
    }
  });

  it('appends each digit for the children, agreeing with the tile-level version', () => {
    const parent = tile(3, 2, 3);
    const viaQuadkey = quadkeyChildren(tileToQuadkey(parent)).map(quadkeyToTile);
    expect(viaQuadkey).toEqual([...tileChildren(parent)]);
  });

  it('refuses a malformed key', () => {
    expect(() => quadkeyParent('9')).toThrow();
    expect(() => quadkeyChildren('9')).toThrow();
  });
});

describe('commonAncestorQuadkey', () => {
  it('finds the deepest shared tile', () => {
    expect(commonAncestorQuadkey('0123', '0132')).toBe('01');
    expect(commonAncestorQuadkey('0123', '0123')).toBe('0123');
  });

  it('returns the empty key when nothing is shared', () => {
    expect(commonAncestorQuadkey('012', '312')).toBe('');
  });

  it('returns the shorter key when one contains the other', () => {
    expect(commonAncestorQuadkey('01', '0123')).toBe('01');
  });

  it('produces a key that contains both inputs', () => {
    const next = rng(53);
    for (let i = 0; i < 200; i += 1) {
      const a = Array.from({ length: 1 + Math.floor(next() * 8) }, () =>
        String(Math.floor(next() * 4)),
      ).join('');
      const b = Array.from({ length: 1 + Math.floor(next() * 8) }, () =>
        String(Math.floor(next() * 4)),
      ).join('');
      const ancestor = commonAncestorQuadkey(a, b);
      expect(quadkeyContains(ancestor, a)).toBe(true);
      expect(quadkeyContains(ancestor, b)).toBe(true);
    }
  });

  it('is symmetric', () => {
    expect(commonAncestorQuadkey('0123', '0132')).toBe(commonAncestorQuadkey('0132', '0123'));
  });
});
