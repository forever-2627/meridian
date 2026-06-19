import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { decodeBase64, decodeBase64Url, encodeBase64, encodeBase64Url } from './base64.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randomBytes(next: () => number, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(next() * 256);
  return bytes;
}

function fromAscii(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
}

function toAscii(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

describe('encodeBase64', () => {
  it('encodes the empty input as the empty string', () => {
    expect(encodeBase64(new Uint8Array(0))).toBe('');
  });

  it('matches the worked examples from the standard', () => {
    expect(encodeBase64(fromAscii('f'))).toBe('Zg==');
    expect(encodeBase64(fromAscii('fo'))).toBe('Zm8=');
    expect(encodeBase64(fromAscii('foo'))).toBe('Zm9v');
    expect(encodeBase64(fromAscii('foob'))).toBe('Zm9vYg==');
    expect(encodeBase64(fromAscii('fooba'))).toBe('Zm9vYmE=');
    expect(encodeBase64(fromAscii('foobar'))).toBe('Zm9vYmFy');
  });

  it('pads to a multiple of four', () => {
    const next = lcg(701);
    for (let length = 0; length < 40; length += 1) {
      expect(encodeBase64(randomBytes(next, length)).length % 4).toBe(0);
    }
  });

  it('grows by four characters for every three bytes', () => {
    const next = lcg(702);
    for (const length of [3, 6, 30, 300]) {
      expect(encodeBase64(randomBytes(next, length)).length).toBe((length / 3) * 4);
    }
  });
});

describe('round trips', () => {
  it('recovers any byte string', () => {
    const next = lcg(711);
    for (let length = 0; length < 200; length += 1) {
      const bytes = randomBytes(next, length);
      expect([...decodeBase64(encodeBase64(bytes))]).toEqual([...bytes]);
    }
  });

  it('recovers every single byte value', () => {
    for (let value = 0; value < 256; value += 1) {
      const bytes = new Uint8Array([value]);
      expect(decodeBase64(encodeBase64(bytes))[0]).toBe(value);
    }
  });

  it('recovers text', () => {
    const text = 'the quick brown fox, 1234567890';
    expect(toAscii(decodeBase64(encodeBase64(fromAscii(text))))).toBe(text);
  });
});

describe('decodeBase64', () => {
  it('decodes the empty string to nothing', () => {
    expect(decodeBase64('')).toHaveLength(0);
  });

  it('refuses a length that is not a multiple of four', () => {
    for (const bad of ['Zg', 'Zm9', 'Zm9vY']) {
      try {
        decodeBase64(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('refuses a character outside the alphabet', () => {
    try {
      decodeBase64('Zm9*');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('refuses padding anywhere but at the end', () => {
    try {
      decodeBase64('Z=9vYmFy');
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('accepts the URL-safe alphabet', () => {
    const bytes = new Uint8Array([251, 255, 190]);
    const standard = encodeBase64(bytes);
    expect(standard).toContain('+');
    const urlSafe = standard.replace(/\+/g, '-').replace(/\//g, '_');
    expect([...decodeBase64(urlSafe)]).toEqual([...bytes]);
  });

  it('reports the right length for each padding case', () => {
    expect(decodeBase64('Zg==')).toHaveLength(1);
    expect(decodeBase64('Zm8=')).toHaveLength(2);
    expect(decodeBase64('Zm9v')).toHaveLength(3);
  });
});

describe('the URL-safe pair', () => {
  it('drops the padding and avoids plus and slash', () => {
    const next = lcg(721);
    for (let length = 1; length < 60; length += 1) {
      const encoded = encodeBase64Url(randomBytes(next, length));
      expect(encoded).not.toContain('=');
      expect(encoded).not.toContain('+');
      expect(encoded).not.toContain('/');
    }
  });

  it('round trips through the padding it dropped', () => {
    const next = lcg(722);
    for (let length = 0; length < 120; length += 1) {
      const bytes = randomBytes(next, length);
      expect([...decodeBase64Url(encodeBase64Url(bytes))]).toEqual([...bytes]);
    }
  });

  it('encodes the same bytes as the standard alphabet, modulo the two characters', () => {
    const next = lcg(723);
    for (let i = 0; i < 40; i += 1) {
      const bytes = randomBytes(next, 30);
      const expected = encodeBase64(bytes)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      expect(encodeBase64Url(bytes)).toBe(expected);
    }
  });
});
