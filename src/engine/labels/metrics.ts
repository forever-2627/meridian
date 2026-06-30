import { require_ } from '../core/errors.js';

/**
 * Enough of a font to measure text without drawing it.
 *
 * Advances are in font units and are scaled by `size / unitsPerEm`, which is how
 * a font file states them. Keeping them in font units means one metrics object
 * serves every size, and the arithmetic is the same one the renderer will do.
 */
export interface FontMetrics {
  readonly family: string;
  readonly unitsPerEm: number;
  /** Above the baseline, positive. */
  readonly ascent: number;
  /** Below the baseline, also positive. */
  readonly descent: number;
  readonly lineGap: number;
  /** Used for any code point the table does not name. */
  readonly defaultAdvance: number;
  readonly advances: ReadonlyMap<number, number>;
}

export interface FontMetricsSpec {
  readonly family: string;
  readonly unitsPerEm?: number;
  readonly ascent: number;
  readonly descent: number;
  readonly lineGap?: number;
  readonly defaultAdvance: number;
  /** Widths by character, which is friendlier to write than by code point. */
  readonly advances?: Readonly<Record<string, number>>;
}

/** Build a metrics object, checking the numbers make a usable font. */
export function fontMetrics(spec: FontMetricsSpec): FontMetrics {
  const unitsPerEm = spec.unitsPerEm ?? 1000;
  const lineGap = spec.lineGap ?? 0;
  require_(
    Number.isFinite(unitsPerEm) && unitsPerEm > 0,
    'MALFORMED_INPUT',
    'unitsPerEm must be a positive number',
    { unitsPerEm },
  );
  for (const [name, value] of [
    ['ascent', spec.ascent],
    ['descent', spec.descent],
    ['lineGap', lineGap],
    ['defaultAdvance', spec.defaultAdvance],
  ] as const) {
    require_(
      Number.isFinite(value) && value >= 0,
      'MALFORMED_INPUT',
      `${name} must not be negative`,
      {
        [name]: value,
      },
    );
  }
  const advances = new Map<number, number>();
  for (const [character, width] of Object.entries(spec.advances ?? {})) {
    const code = character.codePointAt(0);
    if (code === undefined) continue;
    require_(
      Number.isFinite(width) && width >= 0,
      'MALFORMED_INPUT',
      'an advance width must not be negative',
      { character, width },
    );
    advances.set(code, width);
  }
  return {
    family: spec.family,
    unitsPerEm,
    ascent: spec.ascent,
    descent: spec.descent,
    lineGap,
    defaultAdvance: spec.defaultAdvance,
    advances,
  };
}

/**
 * The advance of one code point, in font units.
 *
 * An unknown code point takes the default rather than nothing. A missing glyph
 * still occupies room on the line, and measuring it as zero makes the box too
 * small — the text then overruns whatever was placed beside it, which reads as a
 * placement bug a long way from its cause.
 */
export function advanceOf(metrics: FontMetrics, codePoint: number): number {
  return metrics.advances.get(codePoint) ?? metrics.defaultAdvance;
}

/** Font units to pixels at a size. */
export function scaleFor(metrics: FontMetrics, size: number): number {
  require_(Number.isFinite(size) && size > 0, 'MALFORMED_INPUT', 'a text size must be positive', {
    size,
  });
  return size / metrics.unitsPerEm;
}

/** The distance between the baselines of two lines, in pixels. */
export function lineHeight(metrics: FontMetrics, size: number): number {
  return (metrics.ascent + metrics.descent + metrics.lineGap) * scaleFor(metrics, size);
}

/** The width of one line of text, in pixels. Newlines in it are measured as glyphs. */
export function measureLine(text: string, metrics: FontMetrics, size: number): number {
  const scale = scaleFor(metrics, size);
  let units = 0;
  for (const character of text) {
    const code = character.codePointAt(0);
    if (code === undefined) continue;
    units += advanceOf(metrics, code);
  }
  return units * scale;
}

/** A measured block of text. */
export interface TextBox {
  readonly width: number;
  readonly height: number;
  readonly lines: readonly string[];
  readonly lineHeight: number;
}

/**
 * Break text so no line is wider than `maxWidth`, honouring explicit newlines.
 *
 * A single word wider than the limit is left whole and overruns. Breaking it
 * mid-word would let the caller believe the limit was met while the glyphs say
 * otherwise, and the box it gets back reports the width the text actually needs.
 */
export function wrapText(
  text: string,
  metrics: FontMetrics,
  size: number,
  maxWidth: number,
): readonly string[] {
  require_(
    Number.isFinite(maxWidth) && maxWidth > 0,
    'MALFORMED_INPUT',
    'a wrap width must be positive',
    { maxWidth },
  );
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(' ');
    let line = '';
    for (const word of words) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (line !== '' && measureLine(candidate, metrics, size) > maxWidth) {
        out.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    out.push(line);
  }
  return out;
}

/**
 * Measure a block of text, wrapping it first when a width is given.
 *
 * The width is the widest line, not the total: a wrapped label reserves the room
 * its longest line needs, and summing instead reserves a strip as wide as the
 * whole string, which pushes every neighbouring label off the map.
 */
export function measureText(
  text: string,
  metrics: FontMetrics,
  size: number,
  maxWidth?: number,
): TextBox {
  const lines = maxWidth === undefined ? text.split('\n') : wrapText(text, metrics, size, maxWidth);
  const height = lineHeight(metrics, size);
  let width = 0;
  for (const line of lines) width = Math.max(width, measureLine(line, metrics, size));
  return { width, height: height * lines.length, lines, lineHeight: height };
}

/**
 * Cut text down to `maxWidth`, ending with an ellipsis.
 *
 * The ellipsis is measured as part of the budget, so the result really does fit;
 * appending it after trimming to the limit is the version that overruns by the
 * width of the ellipsis.
 */
export function ellipsize(
  text: string,
  metrics: FontMetrics,
  size: number,
  maxWidth: number,
  ellipsis = '…',
): string {
  require_(
    Number.isFinite(maxWidth) && maxWidth > 0,
    'MALFORMED_INPUT',
    'an ellipsis width must be positive',
    { maxWidth },
  );
  if (measureLine(text, metrics, size) <= maxWidth) return text;
  const budget = maxWidth - measureLine(ellipsis, metrics, size);
  if (budget <= 0) return ellipsis;
  const characters = [...text];
  let kept = '';
  for (const character of characters) {
    const candidate = kept + character;
    if (measureLine(candidate, metrics, size) > budget) break;
    kept = candidate;
  }
  return kept + ellipsis;
}

/** How many glyphs a string is, counting a surrogate pair as one. */
export function glyphCount(text: string): number {
  return [...text].length;
}

/** A synthetic fixed-width font: every glyph advances by half an em. */
export const MONOSPACE_METRICS: FontMetrics = fontMetrics({
  family: 'synthetic-mono',
  unitsPerEm: 1000,
  ascent: 800,
  descent: 200,
  lineGap: 0,
  defaultAdvance: 500,
});

/**
 * A synthetic proportional font.
 *
 * The widths are made up, but they are made up *unevenly*, which is the point: a
 * measurement that only ever sees equal advances passes whether or not it adds
 * them up in the right order.
 */
export const PROPORTIONAL_METRICS: FontMetrics = fontMetrics({
  family: 'synthetic-sans',
  unitsPerEm: 1000,
  ascent: 780,
  descent: 220,
  lineGap: 40,
  defaultAdvance: 520,
  advances: {
    ' ': 260,
    i: 240,
    l: 240,
    j: 260,
    t: 320,
    r: 360,
    f: 320,
    a: 500,
    c: 480,
    e: 500,
    n: 540,
    o: 540,
    s: 460,
    u: 540,
    m: 840,
    w: 760,
    M: 900,
    W: 940,
    I: 280,
  },
});
