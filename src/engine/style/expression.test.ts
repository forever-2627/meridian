import { describe, expect, it } from 'vitest';
import { isGeoError } from '../core/errors.js';
import { colour, parseColour, sameColour, type Colour } from './colour.js';
import {
  checkExpression,
  evaluate,
  interpolationFraction,
  isExpression,
  styleEquals,
  type Expression,
  type StyleContext,
} from './expression.js';

function context(
  properties: Record<string, unknown> = {},
  zoom = 10,
  geometryType = 'Point',
): StyleContext {
  return { properties, zoom, geometryType };
}

function run(expression: Expression, ctx: StyleContext = context()): unknown {
  return evaluate(expression, ctx);
}

function refuses(expression: Expression, ctx: StyleContext = context()): void {
  try {
    evaluate(expression, ctx);
    expect.unreachable();
  } catch (error) {
    expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
  }
}

describe('literals', () => {
  it('gives back anything that is not an operator call', () => {
    expect(run(4)).toBe(4);
    expect(run('red')).toBe('red');
    expect(run(true)).toBe(true);
    expect(run(null)).toBeNull();
  });

  it('wraps an array that should be data', () => {
    expect(run(['literal', [1, 2, 3]])).toEqual([1, 2, 3]);
  });

  it('sees an operator call for what it is', () => {
    expect(isExpression(['get', 'name'])).toBe(true);
    expect(isExpression([1, 2, 3])).toBe(false);
    expect(isExpression(4)).toBe(false);
  });
});

describe('lookup', () => {
  it('reads a property', () => {
    expect(run(['get', 'width'], context({ width: 3 }))).toBe(3);
  });

  it('gives null for a property that is not there', () => {
    expect(run(['get', 'missing'], context({ width: 3 }))).toBeNull();
  });

  it('tells absent apart from falsey', () => {
    // Two different questions, and a filter that conflated them would drop
    // every feature whose count is legitimately zero.
    const ctx = context({ count: 0 });
    expect(run(['has', 'count'], ctx)).toBe(true);
    expect(run(['get', 'count'], ctx)).toBe(0);
    expect(run(['has', 'absent'], ctx)).toBe(false);
  });

  it('reads the context', () => {
    expect(run(['zoom'], context({}, 14))).toBe(14);
    expect(run(['geometry-type'], context({}, 10, 'Polygon'))).toBe('Polygon');
  });

  it('takes a computed property name', () => {
    expect(run(['get', ['concat', 'wi', 'dth']], context({ width: 7 }))).toBe(7);
  });

  it('refuses the wrong number of arguments', () => {
    refuses(['get']);
    refuses(['get', 'a', 'b']);
    refuses(['zoom', 1]);
  });
});

describe('arithmetic', () => {
  it('adds and multiplies any number of arguments', () => {
    expect(run(['+', 1, 2, 3])).toBe(6);
    expect(run(['*', 2, 3, 4])).toBe(24);
    expect(run(['+'])).toBe(0);
    expect(run(['*'])).toBe(1);
  });

  it('negates one argument and subtracts two', () => {
    expect(run(['-', 5])).toBe(-5);
    expect(run(['-', 5, 3])).toBe(2);
    refuses(['-', 1, 2, 3]);
  });

  it('divides and takes a remainder', () => {
    expect(run(['/', 7, 2])).toBe(3.5);
    expect(run(['%', 7, 2])).toBe(1);
  });

  it('refuses division by zero rather than giving infinity', () => {
    refuses(['/', 1, 0]);
    refuses(['%', 1, 0]);
  });

  it('takes a minimum and a maximum', () => {
    expect(run(['min', 3, 1, 2])).toBe(1);
    expect(run(['max', 3, 1, 2])).toBe(3);
  });

  it('rounds half away from zero', () => {
    expect(run(['round', 0.5])).toBe(1);
    expect(run(['round', -0.5])).toBe(-1);
    expect(run(['floor', -0.5])).toBe(-1);
    expect(run(['ceil', -0.5])).toBe(-0);
    expect(run(['abs', -3])).toBe(3);
  });

  it('nests', () => {
    expect(run(['+', ['*', 2, 3], ['-', 10, 4]])).toBe(12);
  });

  it('refuses a value that is not a number', () => {
    refuses(['+', 1, 'two']);
    refuses(['abs', null]);
    refuses(['+', 1, ['get', 'missing']]);
  });
});

describe('comparison', () => {
  it('compares by value and never converts', () => {
    // A style that treated 1 and "1" alike would depend on how the source
    // encoded its numbers, which is not something a style should see.
    expect(run(['==', 1, '1'])).toBe(false);
    expect(run(['!=', 1, '1'])).toBe(true);
    expect(run(['==', 1, 1])).toBe(true);
  });

  it('compares numbers and strings in order', () => {
    expect(run(['<', 1, 2])).toBe(true);
    expect(run(['>=', 2, 2])).toBe(true);
    expect(run(['<', 'a', 'b'])).toBe(true);
    expect(run(['>', 'b', 'a'])).toBe(true);
  });

  it('refuses an ordering comparison across types', () => {
    refuses(['<', 1, 'a']);
    refuses(['>', null, 0]);
  });

  it('compares colours channel by channel', () => {
    expect(run(['==', ['to-colour', '#ff0000'], ['to-colour', 'rgb(255, 0, 0)']])).toBe(true);
  });

  it('compares arrays element by element', () => {
    expect(styleEquals([1, 2], [1, 2])).toBe(true);
    expect(styleEquals([1, 2], [1, 2, 3])).toBe(false);
  });
});

describe('logic', () => {
  it('takes all and any', () => {
    expect(run(['all', true, true])).toBe(true);
    expect(run(['all', true, false])).toBe(false);
    expect(run(['any', false, true])).toBe(true);
    expect(run(['any', false, false])).toBe(false);
  });

  it('is empty-true and empty-false respectively', () => {
    expect(run(['all'])).toBe(true);
    expect(run(['any'])).toBe(false);
  });

  it('stops at the argument that settles the answer', () => {
    // Which is what lets a guard be placed before the expression it guards.
    const guarded: Expression = ['all', ['has', 'width'], ['>', ['get', 'width'], 2]];
    expect(run(guarded, context({}))).toBe(false);
    expect(run(guarded, context({ width: 5 }))).toBe(true);
  });

  it('treats anything that is not true as false', () => {
    expect(run(['all', 1])).toBe(false);
    expect(run(['!', 0])).toBe(true);
    expect(run(['!', true])).toBe(false);
  });
});

describe('case and match', () => {
  it('takes the first test that holds', () => {
    const expression: Expression = [
      'case',
      ['>', ['get', 'n'], 10],
      'big',
      ['>', ['get', 'n'], 5],
      'medium',
      'small',
    ];
    expect(run(expression, context({ n: 20 }))).toBe('big');
    expect(run(expression, context({ n: 7 }))).toBe('medium');
    expect(run(expression, context({ n: 1 }))).toBe('small');
  });

  it('matches a label, or any of a list of them', () => {
    const expression: Expression = [
      'match',
      ['get', 'kind'],
      'motorway',
      3,
      ['trunk', 'primary'],
      2,
      1,
    ];
    expect(run(expression, context({ kind: 'motorway' }))).toBe(3);
    expect(run(expression, context({ kind: 'trunk' }))).toBe(2);
    expect(run(expression, context({ kind: 'primary' }))).toBe(2);
    expect(run(expression, context({ kind: 'track' }))).toBe(1);
  });

  it('requires a fallback', () => {
    // A style that silently produces nothing for an unexpected value is far
    // harder to find than one that produces the wrong colour.
    refuses(['case', true, 1]);
    refuses(['match', ['get', 'kind'], 'a', 1]);
  });

  it('evaluates only the branch it takes', () => {
    expect(run(['case', true, 1, ['/', 1, 0]])).toBe(1);
    expect(run(['match', 'a', 'a', 1, ['/', 1, 0]])).toBe(1);
  });

  it('matches without converting', () => {
    expect(run(['match', ['get', 'n'], '1', 'string', 'other'], context({ n: 1 }))).toBe('other');
  });
});

describe('strings', () => {
  it('joins, upcases and downcases', () => {
    expect(run(['concat', 'a', 'b', 1])).toBe('ab1');
    expect(run(['upcase', 'road'])).toBe('ROAD');
    expect(run(['downcase', 'ROAD'])).toBe('road');
    expect(run(['to-string', 4])).toBe('4');
  });

  it('refuses a case change on something that is not a string', () => {
    refuses(['upcase', 4]);
  });
});

describe('interpolate', () => {
  const linear: Expression = ['interpolate', ['linear'], ['zoom'], 0, 0, 10, 100];

  it('gives the stop values at the stops', () => {
    expect(run(linear, context({}, 0))).toBe(0);
    expect(run(linear, context({}, 10))).toBe(100);
  });

  it('gives a value between the stops', () => {
    expect(run(linear, context({}, 5))).toBeCloseTo(50, 9);
    expect(run(linear, context({}, 2.5))).toBeCloseTo(25, 9);
  });

  it('does not extrapolate beyond the ends', () => {
    expect(run(linear, context({}, -5))).toBe(0);
    expect(run(linear, context({}, 50))).toBe(100);
  });

  it('picks the right pair from a longer list', () => {
    const stops: Expression = ['interpolate', ['linear'], ['zoom'], 0, 0, 10, 10, 20, 30];
    expect(run(stops, context({}, 15))).toBeCloseTo(20, 9);
  });

  it('interpolates colours channel by channel', () => {
    const gradient: Expression = [
      'interpolate',
      ['linear'],
      ['zoom'],
      0,
      ['to-colour', '#000000'],
      10,
      ['to-colour', '#ffffff'],
    ];
    const middle = run(gradient, context({}, 5)) as Colour;
    expect(sameColour(middle, colour(0.5, 0.5, 0.5))).toBe(true);
  });

  it('bends the curve with an exponential base', () => {
    const curved: Expression = ['interpolate', ['exponential', 2], ['zoom'], 0, 0, 10, 100];
    const middle = run(curved, context({}, 5)) as number;
    expect(middle).toBeLessThan(50);
    expect(middle).toBeGreaterThan(0);
  });

  it('is linear at a base of one', () => {
    // The formula divides by zero there, so it is taken directly instead.
    const flat: Expression = ['interpolate', ['exponential', 1], ['zoom'], 0, 0, 10, 100];
    expect(run(flat, context({}, 5))).toBeCloseTo(50, 9);
  });

  it('keeps the same curve shape whatever the stops are spaced', () => {
    // The gap between the stops is in the formula, not only the position
    // within it, so widening the stops must not steepen the curve.
    const near = interpolationFraction(['exponential', 2], 0.5, 10);
    const far = interpolationFraction(['exponential', 2], 0.5, 20);
    expect(near).toBeGreaterThan(0);
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(near);
  });

  it('agrees with the published formula', () => {
    const base = 1.5;
    const span = 4;
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      expect(interpolationFraction(['exponential', base], t, span)).toBeCloseTo(
        (base ** (t * span) - 1) / (base ** span - 1),
        12,
      );
    }
  });

  it('refuses stops that do not increase', () => {
    // A stop list needing a sort to make sense is a typo far more often than
    // it is a preference, and sorting hides it behind a plausible gradient.
    refuses(['interpolate', ['linear'], ['zoom'], 10, 0, 0, 100]);
    refuses(['interpolate', ['linear'], ['zoom'], 0, 0, 0, 100]);
  });

  it('refuses a value with no value', () => {
    refuses(['interpolate', ['linear'], ['zoom'], 0, 0, 10]);
  });

  it('refuses an unknown interpolation type', () => {
    refuses(['interpolate', ['cubic'], ['zoom'], 0, 0, 10, 100]);
    refuses(['interpolate', ['exponential', 0], ['zoom'], 0, 0, 10, 100]);
  });

  it('refuses to interpolate something that is not a number or a colour', () => {
    refuses(['interpolate', ['linear'], ['zoom'], 0, 'a', 10, 'b'], context({}, 5));
  });
});

describe('step', () => {
  const steps: Expression = ['step', ['zoom'], 'none', 5, 'small', 10, 'large'];

  it('gives the first value below every stop', () => {
    expect(run(steps, context({}, 0))).toBe('none');
    expect(run(steps, context({}, 4.999))).toBe('none');
  });

  it('takes the last stop at or below the input', () => {
    expect(run(steps, context({}, 5))).toBe('small');
    expect(run(steps, context({}, 9.99))).toBe('small');
    expect(run(steps, context({}, 10))).toBe('large');
    expect(run(steps, context({}, 1000))).toBe('large');
  });

  it('does not blend', () => {
    const numeric: Expression = ['step', ['zoom'], 0, 10, 100];
    expect(run(numeric, context({}, 9.9))).toBe(0);
    expect(run(numeric, context({}, 10))).toBe(100);
  });

  it('refuses stops that do not increase', () => {
    refuses(['step', ['zoom'], 0, 10, 1, 5, 2]);
  });
});

describe('checkExpression', () => {
  it('accepts what evaluates', () => {
    expect(() =>
      checkExpression(['interpolate', ['linear'], ['zoom'], 0, 0, 10, 100]),
    ).not.toThrow();
    expect(() => checkExpression(4)).not.toThrow();
  });

  it('catches a bad shape without a feature', () => {
    for (const bad of [
      ['interpolate', ['linear'], ['zoom'], 10, 0, 0, 100],
      ['case', true, 1],
      ['match', 1, 'a', 2],
      ['step', ['zoom'], 0, 10, 1, 5, 2],
    ] as Expression[]) {
      try {
        checkExpression(bad);
        expect.unreachable();
      } catch (error) {
        expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
      }
    }
  });

  it('reaches into nested arguments', () => {
    try {
      checkExpression(['+', 1, ['case', true, 1]]);
      expect.unreachable();
    } catch (error) {
      expect(isGeoError(error, 'MALFORMED_INPUT')).toBe(true);
    }
  });

  it('leaves a type question to evaluation, since a property has no type yet', () => {
    expect(() => checkExpression(['+', ['get', 'width'], 1])).not.toThrow();
    refuses(['+', ['get', 'width'], 1], context({ width: 'wide' }));
  });
});

describe('unknown operators', () => {
  it('are refused', () => {
    refuses(['nope', 1]);
    refuses(['interpolate-hcl', ['linear'], ['zoom'], 0, 0, 1, 1]);
  });
});

describe('to-colour', () => {
  it('reads a colour from a string and passes one through', () => {
    expect(sameColour(run(['to-colour', '#ff0000']) as Colour, parseColour('#ff0000'))).toBe(true);
    const value = parseColour('#00ff00');
    expect(run(['to-colour', ['literal', value]])).toEqual(value);
  });

  it('refuses something that is not a colour', () => {
    refuses(['to-colour', 4]);
  });
});
