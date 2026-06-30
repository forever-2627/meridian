import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  MONOSPACE_METRICS,
  PROPORTIONAL_METRICS,
  advanceOf,
  ellipsize,
  fontMetrics,
  glyphCount,
  lineHeight,
  measureLine,
  measureText,
  scaleFor,
  wrapText,
} from './metrics.js';

describe('fontMetrics', () => {
  it('keeps what it is given and defaults the rest', () => {
    const metrics = fontMetrics({ family: 'x', ascent: 700, descent: 300, defaultAdvance: 400 });
    expect(metrics.unitsPerEm).toBe(1000);
    expect(metrics.lineGap).toBe(0);
    expect(metrics.family).toBe('x');
  });

  it('reads advances by character into code points', () => {
    const metrics = fontMetrics({
      family: 'x',
      ascent: 700,
      descent: 300,
      defaultAdvance: 400,
      advances: { a: 111, '€': 222 },
    });
    expect(advanceOf(metrics, 'a'.codePointAt(0) as number)).toBe(111);
    expect(advanceOf(metrics, '€'.codePointAt(0) as number)).toBe(222);
  });

  it('gives an unknown code point the default rather than nothing', () => {
    expect(advanceOf(PROPORTIONAL_METRICS, 'ß'.codePointAt(0) as number)).toBe(
      PROPORTIONAL_METRICS.defaultAdvance,
    );
    expect(measureLine('ß', PROPORTIONAL_METRICS, 16)).toBeGreaterThan(0);
  });

  it('refuses numbers that do not make a font', () => {
    const base = { family: 'x', ascent: 700, descent: 300, defaultAdvance: 400 };
    for (const bad of [
      { ...base, unitsPerEm: 0 },
      { ...base, ascent: -1 },
      { ...base, descent: Number.NaN },
      { ...base, lineGap: -5 },
      { ...base, advances: { a: -3 } },
    ]) {
      try {
        fontMetrics(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('measureLine', () => {
  it('is the glyph count times the advance in a fixed-width font', () => {
    for (const size of [10, 16, 32]) {
      const scale = size / 1000;
      expect(measureLine('abcde', MONOSPACE_METRICS, size)).toBeCloseTo(5 * 500 * scale, 9);
    }
  });

  it('scales linearly with the size', () => {
    const at16 = measureLine('measure me', PROPORTIONAL_METRICS, 16);
    expect(measureLine('measure me', PROPORTIONAL_METRICS, 32)).toBeCloseTo(at16 * 2, 9);
  });

  it('separates a narrow glyph from a wide one', () => {
    expect(measureLine('i', PROPORTIONAL_METRICS, 16)).toBeLessThan(
      measureLine('m', PROPORTIONAL_METRICS, 16),
    );
  });

  it('adds up the advances of the glyphs it is given', () => {
    const scale = scaleFor(PROPORTIONAL_METRICS, 20);
    const expected = (240 + 840 + 240) * scale;
    expect(measureLine('imi', PROPORTIONAL_METRICS, 20)).toBeCloseTo(expected, 9);
  });

  it('measures the empty string as nothing', () => {
    expect(measureLine('', PROPORTIONAL_METRICS, 16)).toBe(0);
  });

  it('counts a surrogate pair once', () => {
    expect(glyphCount('a🌍b')).toBe(3);
    expect(measureLine('a🌍b', MONOSPACE_METRICS, 16)).toBeCloseTo(3 * 500 * 0.016, 9);
  });

  it('refuses a size that is not positive', () => {
    for (const bad of [0, -12, Number.NaN]) {
      try {
        measureLine('x', MONOSPACE_METRICS, bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('lineHeight', () => {
  it('is the ascent, the descent and the gap together', () => {
    expect(lineHeight(MONOSPACE_METRICS, 100)).toBeCloseTo(100, 9);
    expect(lineHeight(PROPORTIONAL_METRICS, 100)).toBeCloseTo(104, 9);
  });
});

describe('wrapText', () => {
  it('leaves short text on one line', () => {
    expect(wrapText('short', MONOSPACE_METRICS, 16, 1000)).toEqual(['short']);
  });

  it('breaks on spaces so no line exceeds the limit', () => {
    const limit = measureLine('aaaa aaaa', MONOSPACE_METRICS, 16);
    const lines = wrapText('aaaa aaaa aaaa aaaa', MONOSPACE_METRICS, 16, limit);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(measureLine(line, MONOSPACE_METRICS, 16)).toBeLessThanOrEqual(limit + 1e-9);
    }
  });

  it('honours an explicit newline', () => {
    expect(wrapText('one\ntwo', MONOSPACE_METRICS, 16, 10000)).toEqual(['one', 'two']);
  });

  it('leaves a single word too wide to fit whole', () => {
    const lines = wrapText('unbreakable', MONOSPACE_METRICS, 16, 5);
    expect(lines).toEqual(['unbreakable']);
    expect(measureLine(lines[0] as string, MONOSPACE_METRICS, 16)).toBeGreaterThan(5);
  });

  it('keeps every word, in order', () => {
    const text = 'the quick brown fox jumps over the lazy dog';
    const lines = wrapText(text, PROPORTIONAL_METRICS, 14, 60);
    expect(lines.join(' ')).toBe(text);
  });

  it('refuses a width that is not positive', () => {
    try {
      wrapText('x', MONOSPACE_METRICS, 16, 0);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});

describe('measureText', () => {
  it('is the widest line, not their total', () => {
    const box = measureText('aa\naaaaaa\naaa', MONOSPACE_METRICS, 16);
    expect(box.width).toBeCloseTo(measureLine('aaaaaa', MONOSPACE_METRICS, 16), 9);
    expect(box.lines).toHaveLength(3);
  });

  it('stacks the lines to make the height', () => {
    const box = measureText('a\nb\nc\nd', MONOSPACE_METRICS, 20);
    expect(box.lineHeight).toBeCloseTo(lineHeight(MONOSPACE_METRICS, 20), 9);
    expect(box.height).toBeCloseTo(box.lineHeight * 4, 9);
  });

  it('wraps first when a width is given', () => {
    const narrow = measureText('one two three four', MONOSPACE_METRICS, 16, 60);
    const wide = measureText('one two three four', MONOSPACE_METRICS, 16);
    expect(narrow.lines.length).toBeGreaterThan(wide.lines.length);
    expect(narrow.width).toBeLessThanOrEqual(wide.width);
    expect(narrow.height).toBeGreaterThan(wide.height);
  });

  it('measures one empty line for the empty string', () => {
    const box = measureText('', MONOSPACE_METRICS, 16);
    expect(box.width).toBe(0);
    expect(box.lines).toEqual(['']);
    expect(box.height).toBeCloseTo(lineHeight(MONOSPACE_METRICS, 16), 9);
  });
});

describe('ellipsize', () => {
  it('leaves text that already fits', () => {
    expect(ellipsize('fits', MONOSPACE_METRICS, 16, 1000)).toBe('fits');
  });

  it('produces something that really fits, ellipsis included', () => {
    for (const limit of [20, 40, 80, 130]) {
      const cut = ellipsize('a very long label indeed', MONOSPACE_METRICS, 16, limit);
      expect(measureLine(cut, MONOSPACE_METRICS, 16)).toBeLessThanOrEqual(limit + 1e-9);
    }
  });

  it('keeps as much as the budget allows', () => {
    const cut = ellipsize('abcdefghij', MONOSPACE_METRICS, 16, 60);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.length).toBeGreaterThan(1);
    expect('abcdefghij'.startsWith(cut.slice(0, -1))).toBe(true);
  });

  it('gives back the ellipsis alone when even that does not fit', () => {
    expect(ellipsize('abcdef', MONOSPACE_METRICS, 16, 1)).toBe('…');
  });

  it('refuses a width that is not positive', () => {
    try {
      ellipsize('x', MONOSPACE_METRICS, 16, -1);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });
});
