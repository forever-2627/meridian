import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import {
  ORIGIN,
  add,
  angleBetween,
  angleOf,
  collinear,
  cross,
  distance,
  dot,
  length,
  lengthSquared,
  lerpVec,
  midpointVec,
  negate,
  normalize,
  orientation,
  perpendicular,
  rotate,
  rotateAround,
  sameVec,
  scale,
  signedAngleBetween,
  subtract,
  vec2,
  vecClose,
} from './vector.js';

/** A deterministic generator, so a failure can be reproduced from its seed. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randomVec(next: () => number, span = 1000): ReturnType<typeof vec2> {
  return vec2((next() - 0.5) * span, (next() - 0.5) * span);
}

describe('vec2', () => {
  it('freezes what it builds', () => {
    const v = vec2(3, 4);
    expect(Object.isFrozen(v)).toBe(true);
  });

  it('refuses a coordinate that is not finite', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity]) {
      expect(() => vec2(bad, 0)).toThrow();
      try {
        vec2(0, bad);
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });
});

describe('arithmetic', () => {
  it('adds and subtracts as inverses', () => {
    const next = lcg(11);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      expect(vecClose(subtract(add(a, b), b), a, 1e-9)).toBe(true);
    }
  });

  it('negation is scaling by minus one', () => {
    const next = lcg(12);
    for (let i = 0; i < 100; i += 1) {
      const a = randomVec(next);
      expect(sameVec(negate(a), scale(a, -1))).toBe(true);
    }
  });

  it('relates the dot product to the lengths and the angle', () => {
    const next = lcg(13);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const viaAngle = length(a) * length(b) * Math.cos(angleBetween(a, b));
      expect(dot(a, b)).toBeCloseTo(viaAngle, 6);
    }
  });

  it('relates the cross product to the lengths and the angle', () => {
    const next = lcg(14);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const viaAngle = length(a) * length(b) * Math.sin(angleBetween(a, b));
      expect(Math.abs(cross(a, b))).toBeCloseTo(viaAngle, 6);
    }
  });

  it('agrees with the square root of the squared length', () => {
    const next = lcg(15);
    for (let i = 0; i < 100; i += 1) {
      const a = randomVec(next);
      expect(length(a)).toBeCloseTo(Math.sqrt(lengthSquared(a)), 9);
    }
  });

  it('measures distance as the length of the difference', () => {
    const next = lcg(16);
    for (let i = 0; i < 100; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      expect(distance(a, b)).toBeCloseTo(length(subtract(a, b)), 9);
    }
  });
});

describe('normalize', () => {
  it('produces unit length in the same direction', () => {
    const next = lcg(21);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      if (length(a) < 1e-6) continue;
      const unit = normalize(a);
      expect(length(unit)).toBeCloseTo(1, 12);
      expect(angleBetween(unit, a)).toBeCloseTo(0, 9);
    }
  });

  it('returns the origin unchanged rather than dividing by zero', () => {
    expect(sameVec(normalize(ORIGIN), ORIGIN)).toBe(true);
    expect(Number.isNaN(normalize(ORIGIN).x)).toBe(false);
  });
});

describe('rotation', () => {
  it('preserves length', () => {
    const next = lcg(31);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const angle = (next() - 0.5) * 20;
      expect(length(rotate(a, angle))).toBeCloseTo(length(a), 9);
    }
  });

  it('composes additively', () => {
    const next = lcg(32);
    for (let i = 0; i < 100; i += 1) {
      const a = randomVec(next);
      const p = (next() - 0.5) * 6;
      const q = (next() - 0.5) * 6;
      expect(vecClose(rotate(rotate(a, p), q), rotate(a, p + q), 1e-9)).toBe(true);
    }
  });

  it('turns a quarter circle the same way perpendicular does', () => {
    const next = lcg(33);
    for (let i = 0; i < 100; i += 1) {
      const a = randomVec(next);
      expect(vecClose(rotate(a, Math.PI / 2), perpendicular(a), 1e-9)).toBe(true);
    }
  });

  it('leaves the centre fixed when rotating about it', () => {
    const centre = vec2(17, -4);
    expect(vecClose(rotateAround(centre, centre, 1.2), centre, 1e-12)).toBe(true);
  });

  it('keeps the distance to the centre', () => {
    const next = lcg(34);
    const centre = vec2(-30, 8);
    for (let i = 0; i < 100; i += 1) {
      const a = randomVec(next);
      const turned = rotateAround(a, centre, next() * 6);
      expect(distance(turned, centre)).toBeCloseTo(distance(a, centre), 8);
    }
  });
});

describe('angles', () => {
  it('reads the angle of an axis vector', () => {
    expect(angleOf(vec2(1, 0))).toBeCloseTo(0, 12);
    expect(angleOf(vec2(0, 1))).toBeCloseTo(Math.PI / 2, 12);
    expect(angleOf(vec2(-1, 0))).toBeCloseTo(Math.PI, 12);
    expect(angleOf(vec2(0, -1))).toBeCloseTo(-Math.PI / 2, 12);
  });

  it('measures the unsigned angle in the first half turn', () => {
    const next = lcg(41);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const angle = angleBetween(a, b);
      expect(angle).toBeGreaterThanOrEqual(0);
      expect(angle).toBeLessThanOrEqual(Math.PI + 1e-12);
      expect(angleBetween(b, a)).toBeCloseTo(angle, 12);
    }
  });

  it('keeps its precision where acos would lose it', () => {
    // Two vectors a hundred-millionth of a radian apart. The acos form returns
    // zero here because the cosine of that angle rounds to one.
    const a = vec2(1, 0);
    const b = vec2(Math.cos(1e-8), Math.sin(1e-8));
    expect(angleBetween(a, b)).toBeCloseTo(1e-8, 15);
    expect(Math.acos(dot(a, b) / (length(a) * length(b)))).not.toBeCloseTo(1e-8, 12);
  });

  it('signs the angle by the turn direction', () => {
    expect(signedAngleBetween(vec2(1, 0), vec2(0, 1))).toBeCloseTo(Math.PI / 2, 12);
    expect(signedAngleBetween(vec2(0, 1), vec2(1, 0))).toBeCloseTo(-Math.PI / 2, 12);
  });

  it('makes the signed angle the difference of the two headings', () => {
    const next = lcg(42);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      let expected = angleOf(b) - angleOf(a);
      while (expected > Math.PI) expected -= 2 * Math.PI;
      while (expected <= -Math.PI) expected += 2 * Math.PI;
      expect(signedAngleBetween(a, b)).toBeCloseTo(expected, 9);
    }
  });
});

describe('interpolation', () => {
  it('hits the endpoints', () => {
    const a = vec2(2, 3);
    const b = vec2(-9, 14);
    expect(sameVec(lerpVec(a, b, 0), a)).toBe(true);
    expect(sameVec(lerpVec(a, b, 1), b)).toBe(true);
  });

  it('splits the distance in proportion', () => {
    const next = lcg(51);
    for (let i = 0; i < 100; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const t = next();
      const p = lerpVec(a, b, t);
      expect(distance(a, p)).toBeCloseTo(t * distance(a, b), 8);
      expect(distance(p, b)).toBeCloseTo((1 - t) * distance(a, b), 8);
    }
  });

  it('makes the midpoint the half-way interpolation', () => {
    const next = lcg(52);
    for (let i = 0; i < 100; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      expect(vecClose(midpointVec(a, b), lerpVec(a, b, 0.5), 1e-12)).toBe(true);
    }
  });
});

describe('orientation', () => {
  it('reads a counter-clockwise triangle as positive', () => {
    expect(orientation(vec2(0, 0), vec2(1, 0), vec2(0, 1))).toBe(1);
  });

  it('reads a clockwise triangle as negative', () => {
    expect(orientation(vec2(0, 0), vec2(0, 1), vec2(1, 0))).toBe(-1);
  });

  it('reads points on a line as collinear', () => {
    for (let i = 2; i < 20; i += 1) {
      expect(collinear(vec2(0, 0), vec2(3, 6), vec2(3 * i, 6 * i))).toBe(true);
    }
  });

  it('reverses when two of the points are swapped', () => {
    const next = lcg(61);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const c = randomVec(next);
      expect(orientation(a, c, b)).toBe(-orientation(a, b, c));
    }
  });

  it('is invariant under a cyclic shift', () => {
    const next = lcg(62);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const c = randomVec(next);
      expect(orientation(b, c, a)).toBe(orientation(a, b, c));
    }
  });

  it('agrees with the sign of twice the triangle area', () => {
    const next = lcg(63);
    for (let i = 0; i < 200; i += 1) {
      const a = randomVec(next);
      const b = randomVec(next);
      const c = randomVec(next);
      const twiceArea = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(twiceArea) < 1e-6) continue;
      expect(orientation(a, b, c)).toBe(Math.sign(twiceArea));
    }
  });
});
