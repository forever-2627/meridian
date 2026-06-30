import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { planeBox } from '../geometry/polygon.js';
import { vec2 } from '../geometry/vector.js';
import {
  CollisionIndex,
  boundsOfOriented,
  fromPlaneBox,
  orientedBox,
  orientedBoxContains,
  orientedBoxesOverlap,
  orientedCorners,
  padOriented,
} from './collision.js';

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('orientedCorners', () => {
  it('gives the upright corners when the angle is zero', () => {
    const corners = orientedCorners(orientedBox(vec2(10, 20), 4, 2));
    expect(corners).toEqual([vec2(8, 19), vec2(12, 19), vec2(12, 21), vec2(8, 21)]);
  });

  it('turns clockwise on screen for a positive angle', () => {
    // Screen y grows downward, so a positive rotation carries the top-left
    // corner to the right, which is what a viewer sees as clockwise.
    const corners = orientedCorners(orientedBox(vec2(0, 0), 2, 2, 90));
    const first = corners[0];
    expect(first?.x).toBeCloseTo(1, 9);
    expect(first?.y).toBeCloseTo(-1, 9);
  });

  it('keeps the side lengths whatever the angle', () => {
    const next = lcg(6001);
    for (let i = 0; i < 100; i += 1) {
      const box = orientedBox(vec2(0, 0), 30, 8, next() * 360);
      const corners = orientedCorners(box);
      const a = corners[0];
      const b = corners[1];
      const c = corners[2];
      if (a === undefined || b === undefined || c === undefined) continue;
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(30, 6);
      expect(Math.hypot(c.x - b.x, c.y - b.y)).toBeCloseTo(8, 6);
    }
  });
});

describe('boundsOfOriented', () => {
  it('is the box itself when it is upright', () => {
    expect(boundsOfOriented(orientedBox(vec2(5, 5), 10, 4))).toEqual(planeBox(0, 3, 10, 7));
  });

  it('grows around a turned box', () => {
    const bounds = boundsOfOriented(orientedBox(vec2(0, 0), 10, 2, 45));
    const side = (10 + 2) / Math.SQRT2;
    expect(bounds.maxX - bounds.minX).toBeCloseTo(side, 6);
    expect(bounds.maxY - bounds.minY).toBeCloseTo(side, 6);
  });

  it('is the same after a half turn', () => {
    const upright = boundsOfOriented(orientedBox(vec2(3, 4), 10, 2));
    const turned = boundsOfOriented(orientedBox(vec2(3, 4), 10, 2, 180));
    expect(turned.minX).toBeCloseTo(upright.minX, 9);
    expect(turned.maxY).toBeCloseTo(upright.maxY, 9);
  });

  it('round trips an upright box through fromPlaneBox', () => {
    const box = planeBox(1, 2, 9, 6);
    expect(boundsOfOriented(fromPlaneBox(box))).toEqual(box);
  });
});

describe('orientedBoxesOverlap', () => {
  it('finds a box overlapping itself', () => {
    const box = orientedBox(vec2(0, 0), 10, 4, 33);
    expect(orientedBoxesOverlap(box, box)).toBe(true);
  });

  it('separates boxes that are well apart', () => {
    expect(
      orientedBoxesOverlap(orientedBox(vec2(0, 0), 10, 4), orientedBox(vec2(100, 0), 10, 4)),
    ).toBe(false);
  });

  it('does not count touching as overlapping', () => {
    const left = orientedBox(vec2(0, 0), 10, 4);
    const right = orientedBox(vec2(10, 0), 10, 4);
    expect(orientedBoxesOverlap(left, right)).toBe(false);
    expect(orientedBoxesOverlap(left, orientedBox(vec2(9.99, 0), 10, 4))).toBe(true);
  });

  it('needs the turned test: a pair that misses upright and meets turned', () => {
    // A long bar sitting above a square, far enough that upright they miss. Turn
    // the bar a quarter turn and its length now reaches down into the square,
    // which an upright test on the same two boxes would never see.
    const square = orientedBox(vec2(0, 0), 4, 4);
    const upright = orientedBox(vec2(0, 6), 10, 1);
    const turned = orientedBox(vec2(0, 6), 10, 1, 90);
    expect(orientedBoxesOverlap(square, upright)).toBe(false);
    expect(orientedBoxesOverlap(square, turned)).toBe(true);
  });

  it('agrees with sampling the shared area', () => {
    // Independent evidence: if a point drawn inside one box lies inside the
    // other, they overlap, whatever the separating axes say.
    const next = lcg(6011);
    for (let trial = 0; trial < 400; trial += 1) {
      const a = orientedBox(
        vec2((next() - 0.5) * 40, (next() - 0.5) * 40),
        4 + next() * 20,
        2 + next() * 10,
        next() * 360,
      );
      const b = orientedBox(
        vec2((next() - 0.5) * 40, (next() - 0.5) * 40),
        4 + next() * 20,
        2 + next() * 10,
        next() * 360,
      );
      let shared = false;
      for (const box of [a, b]) {
        const other = box === a ? b : a;
        for (let sample = 0; sample < 200 && !shared; sample += 1) {
          const point = vec2(
            box.centre.x + (next() - 0.5) * box.width,
            box.centre.y + (next() - 0.5) * box.height,
          );
          if (orientedBoxContains(box, point) && orientedBoxContains(other, point)) shared = true;
        }
      }
      if (shared) expect(orientedBoxesOverlap(a, b)).toBe(true);
    }
  });

  it('is symmetric', () => {
    const next = lcg(6021);
    for (let trial = 0; trial < 300; trial += 1) {
      const a = orientedBox(vec2(next() * 30, next() * 30), 10, 3, next() * 360);
      const b = orientedBox(vec2(next() * 30, next() * 30), 8, 5, next() * 360);
      expect(orientedBoxesOverlap(a, b)).toBe(orientedBoxesOverlap(b, a));
    }
  });

  it('is unmoved by turning both boxes about the same point', () => {
    const next = lcg(6031);
    for (let trial = 0; trial < 200; trial += 1) {
      const a = orientedBox(vec2(next() * 20 - 10, next() * 20 - 10), 12, 4, next() * 360);
      const b = orientedBox(vec2(next() * 20 - 10, next() * 20 - 10), 9, 6, next() * 360);
      const before = orientedBoxesOverlap(a, b);
      const turn = 37;
      const radians = (turn * Math.PI) / 180;
      const spin = (box: typeof a): typeof a =>
        orientedBox(
          vec2(
            box.centre.x * Math.cos(radians) - box.centre.y * Math.sin(radians),
            box.centre.x * Math.sin(radians) + box.centre.y * Math.cos(radians),
          ),
          box.width,
          box.height,
          box.angle + turn,
        );
      expect(orientedBoxesOverlap(spin(a), spin(b))).toBe(before);
    }
  });

  it('treats a box with no area as touching nothing', () => {
    expect(
      orientedBoxesOverlap(orientedBox(vec2(0, 0), 0, 4), orientedBox(vec2(0, 0), 10, 4)),
    ).toBe(false);
  });

  it('refuses a size or an angle that is not usable', () => {
    for (const build of [
      () => orientedBox(vec2(0, 0), -1, 4),
      () => orientedBox(vec2(0, 0), 4, Number.NaN),
      () => orientedBox(vec2(0, 0), 4, 4, Infinity),
    ]) {
      try {
        build();
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('padOriented', () => {
  it('grows the box on every side', () => {
    const padded = padOriented(orientedBox(vec2(0, 0), 10, 4), 2);
    expect(padded.width).toBe(14);
    expect(padded.height).toBe(8);
    expect(padded.centre).toEqual(vec2(0, 0));
  });

  it('turns a near miss into a collision', () => {
    const left = orientedBox(vec2(0, 0), 10, 4);
    const right = orientedBox(vec2(11, 0), 10, 4);
    expect(orientedBoxesOverlap(left, right)).toBe(false);
    // A pad of exactly half the gap only brings them into contact, and contact
    // is not a collision; anything more is.
    expect(orientedBoxesOverlap(padOriented(left, 0.5), right)).toBe(false);
    expect(orientedBoxesOverlap(padOriented(left, 1.5), right)).toBe(true);
  });

  it('never shrinks below nothing', () => {
    expect(padOriented(orientedBox(vec2(0, 0), 4, 4), -10).width).toBe(0);
  });
});

describe('CollisionIndex', () => {
  it('starts empty', () => {
    const index = new CollisionIndex();
    expect(index.size).toBe(0);
    expect(index.collides(orientedBox(vec2(0, 0), 10, 4))).toBe(false);
  });

  it('reports a collision with what it holds', () => {
    const index = new CollisionIndex();
    index.insert('a', orientedBox(vec2(0, 0), 10, 4));
    expect(index.collides(orientedBox(vec2(5, 0), 10, 4))).toBe(true);
    expect(index.collides(orientedBox(vec2(50, 0), 10, 4))).toBe(false);
  });

  it('takes a free box and refuses a blocked one', () => {
    const index = new CollisionIndex();
    expect(index.add('a', orientedBox(vec2(0, 0), 10, 4))).toBe(true);
    expect(index.add('b', orientedBox(vec2(3, 0), 10, 4))).toBe(false);
    expect(index.add('c', orientedBox(vec2(30, 0), 10, 4))).toBe(true);
    expect(index.size).toBe(2);
    expect(index.placed().map((entry) => entry.id)).toEqual(['a', 'c']);
  });

  it('gives the same answers whatever the cell size', () => {
    const next = lcg(6101);
    const boxes = Array.from({ length: 200 }, () =>
      orientedBox(
        vec2((next() - 0.5) * 800, (next() - 0.5) * 600),
        20 + next() * 60,
        10,
        next() * 360,
      ),
    );
    const answers = [4, 16, 64, 512].map((cellSize) => {
      const index = new CollisionIndex(cellSize);
      const taken: string[] = [];
      boxes.forEach((box, i) => {
        if (index.add(String(i), box)) taken.push(String(i));
      });
      return taken;
    });
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  });

  it('agrees with checking every box by hand', () => {
    const next = lcg(6111);
    const index = new CollisionIndex(32);
    const held: ReturnType<typeof orientedBox>[] = [];
    for (let i = 0; i < 150; i += 1) {
      const box = orientedBox(
        vec2((next() - 0.5) * 400, (next() - 0.5) * 400),
        10 + next() * 40,
        8,
        next() * 360,
      );
      const byHand = held.some((other) => orientedBoxesOverlap(other, box));
      expect(index.collides(box)).toBe(byHand);
      if (!byHand) {
        index.insert(String(i), box);
        held.push(box);
      }
    }
  });

  it('finds a box far from the origin, where the cell indices go negative', () => {
    const index = new CollisionIndex(64);
    index.insert('a', orientedBox(vec2(-5000, -7000), 20, 10));
    expect(index.collides(orientedBox(vec2(-4995, -7000), 20, 10))).toBe(true);
  });

  it('empties on clear, keeping the cell size', () => {
    const index = new CollisionIndex(16);
    index.insert('a', orientedBox(vec2(0, 0), 10, 4));
    index.clear();
    expect(index.size).toBe(0);
    expect(index.cellSize).toBe(16);
    expect(index.collides(orientedBox(vec2(0, 0), 10, 4))).toBe(false);
  });

  it('refuses a cell size that is not positive', () => {
    for (const bad of [0, -8, Number.NaN]) {
      try {
        new CollisionIndex(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});
