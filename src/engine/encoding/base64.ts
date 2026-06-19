import { GeoError, require_ } from '../core/errors.js';

const STANDARD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * The reverse table, built once. Both the standard alphabet and the URL-safe
 * variant are accepted: `-` and `_` map to the same values as `+` and `/`, and
 * no string can mean two things because the two alphabets agree everywhere
 * else.
 */
const REVERSE: Int8Array = (() => {
  const table = new Int8Array(128).fill(-1);
  for (let i = 0; i < STANDARD.length; i += 1) {
    table[STANDARD.charCodeAt(i)] = i;
  }
  table['-'.charCodeAt(0)] = 62;
  table['_'.charCodeAt(0)] = 63;
  return table;
})();

/**
 * Encode bytes as base64 with `=` padding.
 *
 * Written out rather than delegated to the platform: this engine has to run in
 * a worker, a test runner and a server, and those disagree about which of
 * `btoa`, `Buffer` and `TextEncoder` exist.
 */
export function encodeBase64(bytes: Uint8Array): string {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number;
    const b = i + 1 < bytes.length ? (bytes[i + 1] as number) : 0;
    const c = i + 2 < bytes.length ? (bytes[i + 2] as number) : 0;
    const triple = (a << 16) | (b << 8) | c;
    out.push(STANDARD[(triple >> 18) & 0x3f] as string);
    out.push(STANDARD[(triple >> 12) & 0x3f] as string);
    out.push(i + 1 < bytes.length ? (STANDARD[(triple >> 6) & 0x3f] as string) : '=');
    out.push(i + 2 < bytes.length ? (STANDARD[triple & 0x3f] as string) : '=');
  }
  return out.join('');
}

/** Decode base64, accepting either alphabet. Padding must be at the end and nowhere else. */
export function decodeBase64(text: string): Uint8Array {
  if (text.length === 0) return new Uint8Array(0);
  require_(text.length % 4 === 0, 'MALFORMED_INPUT', 'base64 length must be a multiple of four', {
    length: text.length,
  });

  let padding = 0;
  while (padding < 2 && text[text.length - 1 - padding] === '=') padding += 1;
  for (let i = 0; i < text.length - padding; i += 1) {
    if (text[i] === '=') {
      throw new GeoError('MALFORMED_INPUT', 'base64 padding must be at the end', { at: i });
    }
  }

  const bytes = new Uint8Array((text.length / 4) * 3 - padding);
  let cursor = 0;
  for (let i = 0; i < text.length; i += 4) {
    let quad = 0;
    for (let k = 0; k < 4; k += 1) {
      const character = text.charCodeAt(i + k);
      if (text[i + k] === '=') {
        quad = quad << 6;
        continue;
      }
      const value = character < 128 ? (REVERSE[character] as number) : -1;
      if (value < 0) {
        throw new GeoError('MALFORMED_INPUT', 'base64 contains a character outside the alphabet', {
          at: i + k,
          character: text[i + k],
        });
      }
      quad = (quad << 6) | value;
    }
    if (cursor < bytes.length) bytes[cursor++] = (quad >> 16) & 0xff;
    if (cursor < bytes.length) bytes[cursor++] = (quad >> 8) & 0xff;
    if (cursor < bytes.length) bytes[cursor++] = quad & 0xff;
  }
  return bytes;
}

/** Encode with the URL-safe alphabet and no padding. */
export function encodeBase64Url(bytes: Uint8Array): string {
  return encodeBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decode a URL-safe string, restoring the padding the encoder dropped. */
export function decodeBase64Url(text: string): Uint8Array {
  const remainder = text.length % 4;
  const padded = remainder === 0 ? text : text + '='.repeat(4 - remainder);
  return decodeBase64(padded);
}
