import { require_ } from '../../engine/core/errors.js';
import type { Vec2 } from '../../engine/geometry/vector.js';
import type { Colour } from '../../engine/style/colour.js';
import type { CircleDraw, Draw, FillDraw, LineDraw, Scene, TextAnchor, TextDraw } from './scene.js';

/**
 * The part of a 2D drawing surface this needs.
 *
 * Named rather than taken as the browser's own context type so that the painter
 * can be driven by a recording double in a test. Everything below is a call the
 * canvas API already has, in the same shape, so the browser's context satisfies
 * this without an adapter.
 */
export interface Painter {
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  fill(rule?: 'nonzero' | 'evenodd'): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  font: string;
  textAlign: string;
  textBaseline: string;
}

/**
 * A colour and an opacity as one CSS value.
 *
 * The two are multiplied here rather than when the scene is built, because they
 * come from separate style properties: a scene that has already merged them
 * cannot say which of the two made a feature invisible.
 */
export function cssColour(value: Colour, opacity = 1): string {
  const channel = (amount: number): number => Math.round(Math.min(1, Math.max(0, amount)) * 255);
  const alpha = Math.min(1, Math.max(0, value.a * opacity));
  return `rgba(${channel(value.r)}, ${channel(value.g)}, ${channel(value.b)}, ${alpha})`;
}

/** The alignment a text anchor asks for, as the canvas names it. */
export function alignmentFor(anchor: TextAnchor): {
  readonly align: string;
  readonly baseline: string;
} {
  switch (anchor) {
    case 'left':
      return { align: 'left', baseline: 'middle' };
    case 'right':
      return { align: 'right', baseline: 'middle' };
    case 'top':
      return { align: 'center', baseline: 'top' };
    case 'bottom':
      return { align: 'center', baseline: 'bottom' };
    case 'centre':
      return { align: 'center', baseline: 'middle' };
  }
}

function tracePath(painter: Painter, points: readonly Vec2[], close: boolean): void {
  const [first, ...rest] = points;
  if (first === undefined) return;
  painter.moveTo(first.x, first.y);
  for (const point of rest) painter.lineTo(point.x, point.y);
  if (close) painter.closePath();
}

function paintFill(painter: Painter, draw: FillDraw): void {
  painter.beginPath();
  for (const ring of draw.rings) tracePath(painter, ring, true);
  painter.fillStyle = cssColour(draw.colour, draw.opacity);
  // Non-zero, not even-odd: even-odd cannot tell a hole from a second disjoint
  // part of the same polygon, so a multipolygon whose parts overlap comes out
  // with the overlap punched out.
  painter.fill('nonzero');
  if (draw.outline !== null) {
    painter.strokeStyle = cssColour(draw.outline, draw.opacity);
    painter.lineWidth = 1;
    painter.stroke();
  }
}

function paintLine(painter: Painter, draw: LineDraw): void {
  painter.beginPath();
  tracePath(painter, draw.path, false);
  painter.strokeStyle = cssColour(draw.colour, draw.opacity);
  painter.lineWidth = draw.width;
  painter.lineCap = draw.cap;
  painter.lineJoin = draw.join;
  painter.stroke();
}

function paintCircle(painter: Painter, draw: CircleDraw): void {
  painter.beginPath();
  painter.arc(draw.at.x, draw.at.y, draw.radius, 0, Math.PI * 2);
  painter.fillStyle = cssColour(draw.colour, draw.opacity);
  painter.fill();
  if (draw.stroke !== null && draw.strokeWidth > 0) {
    painter.strokeStyle = cssColour(draw.stroke, draw.opacity);
    painter.lineWidth = draw.strokeWidth;
    painter.stroke();
  }
}

/** The stack a label is set in. Sizes are in CSS pixels, like everything else. */
export const TEXT_STACK = 'system-ui, sans-serif';

function paintText(painter: Painter, draw: TextDraw): void {
  const { align, baseline } = alignmentFor(draw.anchor);
  painter.font = `${draw.size}px ${TEXT_STACK}`;
  painter.textAlign = align;
  painter.textBaseline = baseline;
  painter.fillStyle = cssColour(draw.colour, draw.opacity);
  painter.fillText(draw.text, draw.at.x, draw.at.y);
}

/** Issue one draw. Exported so a caller can repaint a single mark. */
export function paintDraw(painter: Painter, draw: Draw): void {
  switch (draw.kind) {
    case 'fill':
      return paintFill(painter, draw);
    case 'line':
      return paintLine(painter, draw);
    case 'circle':
      return paintCircle(painter, draw);
    case 'text':
      return paintText(painter, draw);
  }
}

/**
 * Paint a whole scene onto a surface.
 *
 * The transform is set once from the device pixel ratio and nothing after that
 * has to know about it: the scene is in CSS pixels throughout. A canvas whose
 * backing store is left at the CSS size is upscaled by the browser, and the
 * result is legible but visibly soft — which reads as a font problem rather
 * than as a missing multiplication.
 */
export function paintScene(painter: Painter, scene: Scene, pixelRatio = 1): void {
  require_(
    Number.isFinite(pixelRatio) && pixelRatio > 0,
    'MALFORMED_INPUT',
    'a device pixel ratio must be a positive finite number',
    { pixelRatio },
  );
  require_(
    scene.width > 0 && scene.height > 0,
    'INVALID_BOUNDS',
    'a scene needs a surface with room on it',
    { width: scene.width, height: scene.height },
  );
  painter.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  painter.clearRect(0, 0, scene.width, scene.height);
  for (const draw of scene.draws) paintDraw(painter, draw);
}

/** The backing-store size a surface of this many CSS pixels needs. */
export function backingSize(
  width: number,
  height: number,
  pixelRatio: number,
): { readonly width: number; readonly height: number } {
  return {
    width: Math.max(1, Math.round(width * pixelRatio)),
    height: Math.max(1, Math.round(height * pixelRatio)),
  };
}
