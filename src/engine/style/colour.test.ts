import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  BLACK,
  TRANSPARENT,
  WHITE,
  colour,
  isColour,
  mixColour,
  parseColour,
  sameColour,
  writeColour,
} from './colour.js';

describe('parseColour', () => {
  it('reads the six-digit form', () => {
    expect(sameColour(parseColour('#ff0000'), colour(1, 0, 0))).toBe(true);
    expect(sameColour(parseColour('#00ff00'), colour(0, 1, 0))).toBe(true);
  });

  it('reads the three-digit form as the doubled six', () => {
    expect(sameColour(parseColour('#f00'), parseColour('#ff0000'))).toBe(true);
    expect(sameColour(parseColour('#abc'), parseColour('#aabbcc'))).toBe(true);
  });

  it('reads alpha from the four and eight digit forms', () => {
    expect(parseColour('#00000080').a).toBeCloseTo(128 / 255, 6);
    expect(parseColour('#0000').a).toBe(0);
  });

  it('defaults alpha to opaque', () => {
    expect(parseColour('#123456').a).toBe(1);
    expect(parseColour('rgb(1, 2, 3)').a).toBe(1);
  });

  it('reads the functional forms', () => {
    expect(sameColour(parseColour('rgb(255, 0, 0)'), colour(1, 0, 0))).toBe(true);
    expect(parseColour('rgba(0, 0, 0, 0.5)').a).toBe(0.5);
  });

  it('reads a channel given as a percentage as a percentage', () => {
    expect(sameColour(parseColour('rgb(100%, 0%, 50%)'), colour(1, 0, 0.5))).toBe(true);
  });

  it('reads alpha as a fraction even where the others are out of 255', () => {
    // Alpha has been a fraction in every form this notation has ever had.
    expect(parseColour('rgba(255, 255, 255, 1)').a).toBe(1);
  });

  it('is not fussy about case or spacing', () => {
    for (const text of ['#FF0000', ' #ff0000 ', 'RGB(255,0,0)', 'rgb( 255 , 0 , 0 )']) {
      expect(sameColour(parseColour(text), colour(1, 0, 0))).toBe(true);
    }
  });

  it('clamps a channel out of range rather than refusing it', () => {
    expect(parseColour('rgb(300, -20, 0)').r).toBe(1);
    expect(parseColour('rgb(300, -20, 0)').g).toBe(0);
  });

  it('refuses something that is not a colour', () => {
    for (const bad of ['red', '#12345', 'rgb(1, 2)', 'rgb(a, b, c)', '', 'hsl(0, 0%, 0%)']) {
      try {
        parseColour(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('writeColour', () => {
  it('writes the six-digit form when fully opaque', () => {
    expect(writeColour(colour(1, 0, 0))).toBe('#ff0000');
  });

  it('writes alpha only when it is not opaque', () => {
    // Writing it always would turn every colour in a round-tripped style into
    // the eight-digit form, which is a large and pointless diff.
    expect(writeColour(colour(0, 0, 0, 1))).toBe('#000000');
    expect(writeColour(colour(0, 0, 0, 0))).toBe('#00000000');
  });

  it('round trips every written form', () => {
    for (const text of ['#ff0000', '#123456', '#0a0b0c80', '#ffffff']) {
      expect(writeColour(parseColour(text))).toBe(text);
    }
  });
});

describe('mixColour', () => {
  it('gives the ends at nought and one', () => {
    expect(sameColour(mixColour(BLACK, WHITE, 0), BLACK)).toBe(true);
    expect(sameColour(mixColour(BLACK, WHITE, 1), WHITE)).toBe(true);
  });

  it('blends each channel on the values as written', () => {
    const middle = mixColour(BLACK, WHITE, 0.5);
    expect(middle.r).toBeCloseTo(0.5, 9);
    expect(middle.g).toBeCloseTo(0.5, 9);
  });

  it('blends alpha too', () => {
    expect(mixColour(TRANSPARENT, BLACK, 0.25).a).toBeCloseTo(0.25, 9);
  });

  it('clamps a fraction outside nought to one', () => {
    expect(sameColour(mixColour(BLACK, WHITE, -1), BLACK)).toBe(true);
    expect(sameColour(mixColour(BLACK, WHITE, 2), WHITE)).toBe(true);
  });

  it('is not what an eye reads, and deliberately so', () => {
    // The mean of two encoded values is not the encoding of their mean
    // brightness, so this comes out darker than a perceptual blend would.
    const blend = mixColour(parseColour('#ff0000'), parseColour('#00ff00'), 0.5);
    expect(blend.r).toBeCloseTo(0.5, 6);
    expect(blend.g).toBeCloseTo(0.5, 6);
    expect(blend.r + blend.g).toBeLessThan(1.5);
  });
});

describe('colour', () => {
  it('clamps every channel into range', () => {
    const value = colour(5, -1, 0.5, 9);
    expect([value.r, value.g, value.b, value.a]).toEqual([1, 0, 0.5, 1]);
  });

  it('refuses a channel that is not finite', () => {
    for (const bad of [Number.NaN, Infinity]) {
      try {
        colour(bad, 0, 0);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('cannot be edited', () => {
    expect(Object.isFrozen(colour(1, 1, 1))).toBe(true);
  });
});

describe('isColour', () => {
  it('sees a colour', () => {
    expect(isColour(colour(0, 0, 0))).toBe(true);
  });

  it('does not see something merely shaped like one', () => {
    for (const bad of [null, 'red', 4, { r: 1, g: 1 }, [1, 2, 3, 4]]) {
      expect(isColour(bad)).toBe(false);
    }
  });
});
