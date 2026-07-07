import { require_ } from '../core/errors.js';

/** Four channels from 0 to 1, alpha included. */
export interface Colour {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

const HEX_3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const HEX_4 = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const HEX_6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const HEX_8 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const FUNCTIONAL = /^rgba?\(([^)]*)\)$/i;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Build a colour, clamping each channel into range. */
export function colour(r: number, g: number, b: number, a = 1): Colour {
  for (const value of [r, g, b, a]) {
    require_(Number.isFinite(value), 'MALFORMED_INPUT', 'a colour channel must be finite', {
      r,
      g,
      b,
      a,
    });
  }
  return Object.freeze({ r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(a) });
}

function fromHexPairs(parts: readonly string[]): Colour {
  const values = parts.map((part) => parseInt(part.length === 1 ? part + part : part, 16) / 255);
  return colour(values[0] as number, values[1] as number, values[2] as number, values[3] ?? 1);
}

/**
 * Read a colour in any of the written forms.
 *
 * A channel given as a percentage is read as a percentage; one given as a bare
 * number is read out of 255, except alpha, which is a fraction in every form the
 * notation has ever had.
 */
export function parseColour(text: string): Colour {
  const trimmed = text.trim();
  for (const pattern of [HEX_8, HEX_6, HEX_4, HEX_3]) {
    const match = pattern.exec(trimmed);
    if (match !== null) return fromHexPairs(match.slice(1));
  }
  const functional = FUNCTIONAL.exec(trimmed);
  require_(functional !== null, 'MALFORMED_INPUT', 'not a colour this build reads', { text });
  const parts = (functional[1] as string)
    .split(/[,/]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  require_(
    parts.length === 3 || parts.length === 4,
    'MALFORMED_INPUT',
    'a colour is 3 or 4 parts',
    {
      text,
    },
  );
  const channel = (part: string, alpha: boolean): number => {
    const percent = part.endsWith('%');
    const value = Number(percent ? part.slice(0, -1) : part);
    require_(Number.isFinite(value), 'MALFORMED_INPUT', 'a colour channel must be a number', {
      part,
    });
    if (percent) return value / 100;
    return alpha ? value : value / 255;
  };
  return colour(
    channel(parts[0] as string, false),
    channel(parts[1] as string, false),
    channel(parts[2] as string, false),
    parts[3] === undefined ? 1 : channel(parts[3], true),
  );
}

function hexPair(value: number): string {
  return Math.round(value * 255)
    .toString(16)
    .padStart(2, '0');
}

/**
 * Write a colour back out, in the shortest form that carries it.
 *
 * Alpha is written only when it is not fully opaque. Writing it always would
 * turn every colour in a round-tripped style into the eight-digit form, which is
 * a large and pointless diff against the file it came from.
 */
export function writeColour(value: Colour): string {
  const rgb = `#${hexPair(value.r)}${hexPair(value.g)}${hexPair(value.b)}`;
  return value.a >= 1 ? rgb : `${rgb}${hexPair(value.a)}`;
}

/** Whether two colours are the same to within a rounding of the written form. */
export function sameColour(a: Colour, b: Colour): boolean {
  return (
    Math.abs(a.r - b.r) < 1 / 512 &&
    Math.abs(a.g - b.g) < 1 / 512 &&
    Math.abs(a.b - b.b) < 1 / 512 &&
    Math.abs(a.a - b.a) < 1 / 512
  );
}

/**
 * Blend two colours, channel by channel on the values as written.
 *
 * Not how an eye reads a gradient: a blend halfway between two saturated
 * colours comes out darker than either, because the arithmetic mean of two
 * encoded values is not the encoding of their mean brightness. Every style
 * specification in this family does it this way, and agreeing with them matters
 * more here than being right about perception.
 */
export function mixColour(from: Colour, to: Colour, fraction: number): Colour {
  const t = clamp01(fraction);
  return colour(
    from.r + (to.r - from.r) * t,
    from.g + (to.g - from.g) * t,
    from.b + (to.b - from.b) * t,
    from.a + (to.a - from.a) * t,
  );
}

/** Whether a value is a colour rather than something merely shaped like one. */
export function isColour(value: unknown): value is Colour {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate['r'] === 'number' &&
    typeof candidate['g'] === 'number' &&
    typeof candidate['b'] === 'number' &&
    typeof candidate['a'] === 'number'
  );
}

export const TRANSPARENT: Colour = colour(0, 0, 0, 0);
export const BLACK: Colour = colour(0, 0, 0);
export const WHITE: Colour = colour(1, 1, 1);
