import { describe, expect, it } from 'vitest';
import { vec2 } from '../../engine/geometry/vector.js';
import { colour } from '../../engine/style/colour.js';
import {
  alignmentFor,
  backingSize,
  cssColour,
  paintDraw,
  paintScene,
  type Painter,
} from './paint.js';
import type { Draw, Scene } from './scene.js';

interface Call {
  readonly name: string;
  readonly args: readonly unknown[];
}

/** A painter that writes down what it was asked to do and draws nothing. */
class Recorder implements Painter {
  readonly calls: Call[] = [];
  fillStyle = '';
  strokeStyle = '';
  lineWidth = 0;
  lineCap = '';
  lineJoin = '';
  font = '';
  textAlign = '';
  textBaseline = '';

  private note(name: string, ...args: unknown[]): void {
    this.calls.push({ name, args });
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.note('setTransform', a, b, c, d, e, f);
  }
  clearRect(x: number, y: number, width: number, height: number): void {
    this.note('clearRect', x, y, width, height);
  }
  beginPath(): void {
    this.note('beginPath');
  }
  moveTo(x: number, y: number): void {
    this.note('moveTo', x, y);
  }
  lineTo(x: number, y: number): void {
    this.note('lineTo', x, y);
  }
  closePath(): void {
    this.note('closePath');
  }
  arc(x: number, y: number, radius: number, start: number, end: number): void {
    this.note('arc', x, y, radius, start, end);
  }
  fill(rule?: 'nonzero' | 'evenodd'): void {
    this.note('fill', rule, this.fillStyle);
  }
  stroke(): void {
    this.note('stroke', this.strokeStyle, this.lineWidth);
  }
  fillText(text: string, x: number, y: number): void {
    this.note('fillText', text, x, y, this.font, this.textAlign, this.textBaseline);
  }

  names(): string[] {
    return this.calls.map((call) => call.name);
  }

  only(name: string): Call[] {
    return this.calls.filter((call) => call.name === name);
  }
}

function scene(draws: readonly Draw[]): Scene {
  return { width: 200, height: 100, draws, skipped: 0 };
}

const RED = colour(1, 0, 0);

describe('cssColour', () => {
  it('writes the channels as bytes and the alpha as a fraction', () => {
    expect(cssColour(colour(1, 0.5, 0, 1))).toBe('rgba(255, 128, 0, 1)');
  });

  it('multiplies the alpha by the opacity rather than the channels', () => {
    expect(cssColour(colour(1, 0, 0, 0.5), 0.5)).toBe('rgba(255, 0, 0, 0.25)');
  });

  it('clamps an opacity outside the unit range', () => {
    expect(cssColour(RED, 4)).toBe('rgba(255, 0, 0, 1)');
    expect(cssColour(RED, -1)).toBe('rgba(255, 0, 0, 0)');
  });
});

describe('alignmentFor', () => {
  it('pins the named edge of the text, not the direction it runs', () => {
    expect(alignmentFor('left').align).toBe('left');
    expect(alignmentFor('right').align).toBe('right');
    expect(alignmentFor('top').baseline).toBe('top');
    expect(alignmentFor('bottom').baseline).toBe('bottom');
  });

  it('centres both ways for the centre anchor', () => {
    expect(alignmentFor('centre')).toEqual({ align: 'center', baseline: 'middle' });
  });
});

describe('backingSize', () => {
  it('is the CSS size on a display of one device pixel per CSS pixel', () => {
    expect(backingSize(300, 150, 1)).toEqual({ width: 300, height: 150 });
  });

  it('doubles on a display of two', () => {
    expect(backingSize(300, 150, 2)).toEqual({ width: 600, height: 300 });
  });

  it('rounds a fractional ratio to whole device pixels', () => {
    expect(backingSize(300, 150, 1.5)).toEqual({ width: 450, height: 225 });
    expect(backingSize(101, 101, 1.25)).toEqual({ width: 126, height: 126 });
  });

  it('never produces a canvas of no size', () => {
    expect(backingSize(0.1, 0.1, 1)).toEqual({ width: 1, height: 1 });
  });
});

describe('paintScene', () => {
  it('sets the transform from the ratio before anything is drawn', () => {
    const painter = new Recorder();
    paintScene(painter, scene([]), 2);
    expect(painter.calls[0]).toEqual({ name: 'setTransform', args: [2, 0, 0, 2, 0, 0] });
  });

  it('clears in CSS pixels, since the transform has already scaled them', () => {
    const painter = new Recorder();
    paintScene(painter, scene([]), 3);
    expect(painter.calls[1]).toEqual({ name: 'clearRect', args: [0, 0, 200, 100] });
  });

  it('refuses a ratio that is not a positive number', () => {
    expect(() => paintScene(new Recorder(), scene([]), 0)).toThrow(/pixel ratio/);
    expect(() => paintScene(new Recorder(), scene([]), Number.NaN)).toThrow(/pixel ratio/);
  });

  it('refuses a surface with no room on it', () => {
    const empty: Scene = { width: 0, height: 100, draws: [], skipped: 0 };
    expect(() => paintScene(new Recorder(), empty, 1)).toThrow(/room/);
  });

  it('paints the draws in the order the scene holds them', () => {
    const painter = new Recorder();
    paintScene(
      painter,
      scene([
        {
          kind: 'circle',
          layer: 'a',
          at: vec2(1, 1),
          radius: 2,
          colour: RED,
          opacity: 1,
          stroke: null,
          strokeWidth: 0,
        },
        {
          kind: 'text',
          layer: 'b',
          at: vec2(3, 3),
          text: 'second',
          colour: RED,
          opacity: 1,
          size: 10,
          anchor: 'centre',
        },
      ]),
    );
    expect(painter.names()).toContain('arc');
    const arcAt = painter.names().indexOf('arc');
    const textAt = painter.names().indexOf('fillText');
    expect(arcAt).toBeLessThan(textAt);
  });
});

describe('paintDraw', () => {
  it('closes every ring of a fill and uses the non-zero rule', () => {
    const painter = new Recorder();
    paintDraw(painter, {
      kind: 'fill',
      layer: 'a',
      rings: [
        [vec2(0, 0), vec2(10, 0), vec2(10, 10)],
        [vec2(2, 2), vec2(4, 2), vec2(4, 4)],
      ],
      colour: RED,
      opacity: 1,
      outline: null,
    });
    expect(painter.only('closePath')).toHaveLength(2);
    expect(painter.only('moveTo')).toHaveLength(2);
    expect(painter.only('fill')[0]?.args[0]).toBe('nonzero');
  });

  it('strokes a fill only when it has an outline colour', () => {
    const bare = new Recorder();
    const base = {
      kind: 'fill',
      layer: 'a',
      rings: [[vec2(0, 0), vec2(1, 0), vec2(1, 1)]],
      colour: RED,
      opacity: 1,
    } as const;
    paintDraw(bare, { ...base, outline: null });
    expect(bare.only('stroke')).toHaveLength(0);

    const outlined = new Recorder();
    paintDraw(outlined, { ...base, outline: colour(0, 0, 1) });
    expect(outlined.only('stroke')).toHaveLength(1);
  });

  it('does not close a line, which is not a ring', () => {
    const painter = new Recorder();
    paintDraw(painter, {
      kind: 'line',
      layer: 'a',
      path: [vec2(0, 0), vec2(5, 5), vec2(10, 0)],
      colour: RED,
      opacity: 0.5,
      width: 3,
      cap: 'round',
      join: 'bevel',
    });
    expect(painter.only('closePath')).toHaveLength(0);
    expect(painter.only('lineTo')).toHaveLength(2);
    expect(painter.lineCap).toBe('round');
    expect(painter.lineJoin).toBe('bevel');
    expect(painter.only('stroke')[0]?.args).toEqual(['rgba(255, 0, 0, 0.5)', 3]);
  });

  it('draws an empty path as nothing rather than as a move to nowhere', () => {
    const painter = new Recorder();
    paintDraw(painter, {
      kind: 'line',
      layer: 'a',
      path: [],
      colour: RED,
      opacity: 1,
      width: 1,
      cap: 'butt',
      join: 'miter',
    });
    expect(painter.only('moveTo')).toHaveLength(0);
  });

  it('strokes a circle only when the stroke has a width', () => {
    const painter = new Recorder();
    const base = {
      kind: 'circle',
      layer: 'a',
      at: vec2(4, 4),
      radius: 3,
      colour: RED,
      opacity: 1,
      stroke: colour(0, 0, 0),
    } as const;
    paintDraw(painter, { ...base, strokeWidth: 0 });
    expect(painter.only('stroke')).toHaveLength(0);
    paintDraw(painter, { ...base, strokeWidth: 2 });
    expect(painter.only('stroke')).toHaveLength(1);
  });

  it('sets the font in CSS pixels and aligns the text by its anchor', () => {
    const painter = new Recorder();
    paintDraw(painter, {
      kind: 'text',
      layer: 'a',
      at: vec2(20, 30),
      text: 'Charing Cross',
      colour: RED,
      opacity: 1,
      size: 13,
      anchor: 'left',
    });
    const call = painter.only('fillText')[0];
    expect(call?.args[0]).toBe('Charing Cross');
    expect(call?.args[1]).toBe(20);
    expect(call?.args[2]).toBe(30);
    expect(String(call?.args[3])).toMatch(/^13px /);
    expect(call?.args[4]).toBe('left');
  });
});
