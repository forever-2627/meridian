import { require_ } from '../core/errors.js';
import { isColour, mixColour, parseColour, type Colour } from './colour.js';

/** What an expression can be given and what it can give back. */
export type StyleValue = number | string | boolean | null | Colour | readonly StyleValue[];

/** Everything an expression is allowed to see. */
export interface StyleContext {
  readonly properties: Readonly<Record<string, unknown>>;
  readonly zoom: number;
  readonly geometryType: string;
}

/** An expression: an operator array, or any other value standing for itself. */
export type Expression = StyleValue | readonly unknown[];

function isOperatorCall(value: unknown): value is readonly unknown[] {
  return Array.isArray(value) && value.length > 0 && typeof value[0] === 'string';
}

function asNumber(value: StyleValue, operator: string): number {
  require_(
    typeof value === 'number' && Number.isFinite(value),
    'MALFORMED_INPUT',
    `${operator} needs a finite number`,
    { value },
  );
  return value;
}

function asString(value: StyleValue, operator: string): string {
  require_(typeof value === 'string', 'MALFORMED_INPUT', `${operator} needs a string`, { value });
  return value;
}

/**
 * Whether two values are the same, by value and without converting.
 *
 * `1` and `"1"` are different. A style that treated them alike would depend on
 * how the source encoded its numbers, which is not something a style should be
 * able to see.
 */
export function styleEquals(a: StyleValue, b: StyleValue): boolean {
  if (isColour(a) && isColour(b)) {
    return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => styleEquals(item, b[i] as StyleValue));
  }
  return a === b;
}

function compare(operator: string, a: StyleValue, b: StyleValue): number {
  require_(
    typeof a === typeof b && (typeof a === 'number' || typeof a === 'string'),
    'MALFORMED_INPUT',
    `${operator} compares two numbers or two strings`,
    { a, b },
  );
  if (typeof a === 'number') return a - (b as number);
  return (a as string) < (b as string) ? -1 : (a as string) > (b as string) ? 1 : 0;
}

/** How an interpolation moves between two stops. */
export type InterpolationType = readonly ['linear'] | readonly ['exponential', number];

/**
 * Where the input sits between two stops, once the curve has been applied.
 *
 * A base of one is linear and is taken directly rather than through the
 * formula, which divides by zero there.
 */
export function interpolationFraction(
  type: InterpolationType,
  fraction: number,
  span: number,
): number {
  if (type[0] === 'linear') return fraction;
  const base = type[1];
  if (base === 1) return fraction;
  return (base ** (fraction * span) - 1) / (base ** span - 1);
}

function readInterpolationType(raw: unknown): InterpolationType {
  require_(
    Array.isArray(raw) && raw.length > 0,
    'MALFORMED_INPUT',
    'an interpolation needs a type',
    {
      raw,
    },
  );
  const name = raw[0];
  if (name === 'linear') return ['linear'];
  require_(name === 'exponential', 'MALFORMED_INPUT', 'unknown interpolation type', { name });
  const base = raw[1];
  require_(
    typeof base === 'number' && Number.isFinite(base) && base > 0,
    'MALFORMED_INPUT',
    'an exponential interpolation needs a positive base',
    { base },
  );
  return ['exponential', base];
}

interface Stop {
  readonly at: number;
  readonly value: unknown;
}

/**
 * Read the stop list of an interpolation or a step.
 *
 * Out of order is an error rather than something to sort. A stop list that has
 * to be sorted to make sense is a typo far more often than it is a preference
 * about ordering, and sorting it hides the typo behind a plausible gradient.
 */
function readStops(operator: string, rest: readonly unknown[]): Stop[] {
  require_(rest.length % 2 === 0, 'MALFORMED_INPUT', `${operator} needs a value for each stop`, {
    count: rest.length,
  });
  require_(rest.length >= 2, 'MALFORMED_INPUT', `${operator} needs at least one stop`, {});
  const stops: Stop[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const at = rest[i];
    require_(
      typeof at === 'number' && Number.isFinite(at),
      'MALFORMED_INPUT',
      `${operator} stops must be finite numbers`,
      { at },
    );
    const previous = stops[stops.length - 1];
    require_(
      previous === undefined || at > previous.at,
      'MALFORMED_INPUT',
      `${operator} stops must increase`,
      { at, previous: previous?.at },
    );
    stops.push({ at, value: rest[i + 1] });
  }
  return stops;
}

function blend(from: StyleValue, to: StyleValue, fraction: number): StyleValue {
  if (typeof from === 'number' && typeof to === 'number') {
    return from + (to - from) * fraction;
  }
  if (isColour(from) && isColour(to)) return mixColour(from, to, fraction);
  require_(false, 'MALFORMED_INPUT', 'only numbers and colours can be interpolated', { from, to });
}

/**
 * Evaluate an expression against a context.
 *
 * Anything that is not an operator call stands for itself, which is what makes
 * a bare number or colour string a valid expression everywhere one is wanted.
 */
export function evaluate(expression: Expression, context: StyleContext): StyleValue {
  if (!isOperatorCall(expression)) return expression as StyleValue;
  const [operator, ...rest] = expression as [string, ...unknown[]];
  const run = (value: unknown): StyleValue => evaluate(value as Expression, context);
  const numbers = (): number[] => rest.map((item) => asNumber(run(item), operator));

  switch (operator) {
    case 'literal':
      require_(rest.length === 1, 'MALFORMED_INPUT', 'literal takes one argument', {});
      return rest[0] as StyleValue;
    case 'get': {
      require_(rest.length === 1, 'MALFORMED_INPUT', 'get takes one property name', {});
      const name = asString(run(rest[0]), 'get');
      const value = context.properties[name];
      return value === undefined ? null : (value as StyleValue);
    }
    case 'has':
      require_(rest.length === 1, 'MALFORMED_INPUT', 'has takes one property name', {});
      return Object.hasOwn(context.properties, asString(run(rest[0]), 'has'));
    case 'zoom':
      require_(rest.length === 0, 'MALFORMED_INPUT', 'zoom takes no arguments', {});
      return context.zoom;
    case 'geometry-type':
      require_(rest.length === 0, 'MALFORMED_INPUT', 'geometry-type takes no arguments', {});
      return context.geometryType;

    case '+':
      return numbers().reduce((total, value) => total + value, 0);
    case '*':
      return numbers().reduce((total, value) => total * value, 1);
    case '-': {
      const values = numbers();
      require_(
        values.length === 1 || values.length === 2,
        'MALFORMED_INPUT',
        '- takes one or two numbers',
        { count: values.length },
      );
      return values.length === 1
        ? -(values[0] as number)
        : (values[0] as number) - (values[1] as number);
    }
    case '/':
    case '%': {
      const values = numbers();
      require_(values.length === 2, 'MALFORMED_INPUT', `${operator} takes two numbers`, {
        count: values.length,
      });
      const divisor = values[1] as number;
      require_(divisor !== 0, 'MALFORMED_INPUT', `${operator} by zero`, {});
      return operator === '/' ? (values[0] as number) / divisor : (values[0] as number) % divisor;
    }
    case 'min':
      return Math.min(...numbers());
    case 'max':
      return Math.max(...numbers());
    case 'abs':
    case 'round':
    case 'floor':
    case 'ceil': {
      const values = numbers();
      require_(values.length === 1, 'MALFORMED_INPUT', `${operator} takes one number`, {});
      const value = values[0] as number;
      if (operator === 'abs') return Math.abs(value);
      if (operator === 'floor') return Math.floor(value);
      if (operator === 'ceil') return Math.ceil(value);
      return value < 0 ? -Math.round(-value) : Math.round(value);
    }

    case '==':
    case '!=': {
      require_(rest.length === 2, 'MALFORMED_INPUT', `${operator} takes two values`, {});
      const same = styleEquals(run(rest[0]), run(rest[1]));
      return operator === '==' ? same : !same;
    }
    case '<':
    case '<=':
    case '>':
    case '>=': {
      require_(rest.length === 2, 'MALFORMED_INPUT', `${operator} takes two values`, {});
      const order = compare(operator, run(rest[0]), run(rest[1]));
      if (operator === '<') return order < 0;
      if (operator === '<=') return order <= 0;
      if (operator === '>') return order > 0;
      return order >= 0;
    }

    case 'all': {
      // Stops at the first argument that settles it, so an expression that
      // would error can be guarded by one placed before it.
      for (const item of rest) {
        if (run(item) !== true) return false;
      }
      return true;
    }
    case 'any': {
      for (const item of rest) {
        if (run(item) === true) return true;
      }
      return false;
    }
    case '!':
      require_(rest.length === 1, 'MALFORMED_INPUT', '! takes one value', {});
      return run(rest[0]) !== true;

    case 'case': {
      require_(
        rest.length >= 3 && rest.length % 2 === 1,
        'MALFORMED_INPUT',
        'case takes test and value pairs and a fallback',
        { count: rest.length },
      );
      for (let i = 0; i < rest.length - 1; i += 2) {
        if (run(rest[i]) === true) return run(rest[i + 1]);
      }
      return run(rest[rest.length - 1]);
    }
    case 'match': {
      require_(
        rest.length >= 4 && rest.length % 2 === 0,
        'MALFORMED_INPUT',
        'match takes an input, label and value pairs, and a fallback',
        { count: rest.length },
      );
      const input = run(rest[0]);
      for (let i = 1; i < rest.length - 1; i += 2) {
        const label = rest[i];
        const labels = Array.isArray(label) ? label : [label];
        if (labels.some((one) => styleEquals(input, one as StyleValue))) return run(rest[i + 1]);
      }
      return run(rest[rest.length - 1]);
    }

    case 'concat':
      return rest.map((item) => String(run(item))).join('');
    case 'upcase':
    case 'downcase': {
      require_(rest.length === 1, 'MALFORMED_INPUT', `${operator} takes one string`, {});
      const text = asString(run(rest[0]), operator);
      return operator === 'upcase' ? text.toUpperCase() : text.toLowerCase();
    }
    case 'to-string':
      require_(rest.length === 1, 'MALFORMED_INPUT', 'to-string takes one value', {});
      return String(run(rest[0]));
    case 'to-colour': {
      require_(rest.length === 1, 'MALFORMED_INPUT', 'to-colour takes one value', {});
      const value = run(rest[0]);
      return isColour(value) ? value : parseColour(asString(value, 'to-colour'));
    }

    case 'interpolate': {
      require_(
        rest.length >= 4,
        'MALFORMED_INPUT',
        'interpolate needs a type, an input and stops',
        {},
      );
      const type = readInterpolationType(rest[0]);
      const input = asNumber(run(rest[1]), 'interpolate');
      const stops = readStops('interpolate', rest.slice(2));
      const first = stops[0] as Stop;
      const last = stops[stops.length - 1] as Stop;
      if (input <= first.at) return run(first.value);
      if (input >= last.at) return run(last.value);
      let lower = first;
      let upper = last;
      for (let i = 1; i < stops.length; i += 1) {
        const candidate = stops[i] as Stop;
        if (candidate.at >= input) {
          lower = stops[i - 1] as Stop;
          upper = candidate;
          break;
        }
      }
      const span = upper.at - lower.at;
      const fraction = span === 0 ? 0 : (input - lower.at) / span;
      return blend(run(lower.value), run(upper.value), interpolationFraction(type, fraction, span));
    }
    case 'step': {
      require_(
        rest.length >= 4,
        'MALFORMED_INPUT',
        'step needs an input, a first value and stops',
        {},
      );
      const input = asNumber(run(rest[0]), 'step');
      const below = rest[1];
      const stops = readStops('step', rest.slice(2));
      let chosen: unknown = below;
      for (const stop of stops) {
        if (input >= stop.at) chosen = stop.value;
        else break;
      }
      return run(chosen);
    }

    default:
      require_(false, 'MALFORMED_INPUT', 'unknown operator', { operator });
  }
}

/**
 * Check an expression as far as it can be checked without a feature.
 *
 * Shape only. Whether `["get", "width"]` will give a number is not knowable
 * until a feature is in hand, which is why a type mismatch is reported when the
 * expression runs rather than here.
 */
export function checkExpression(expression: Expression): void {
  if (!isOperatorCall(expression)) return;
  const [operator, ...rest] = expression as [string, ...unknown[]];
  if (operator === 'literal') {
    require_(rest.length === 1, 'MALFORMED_INPUT', 'literal takes one argument', {});
    return;
  }
  if (operator === 'interpolate') {
    require_(
      rest.length >= 4,
      'MALFORMED_INPUT',
      'interpolate needs a type, an input and stops',
      {},
    );
    readInterpolationType(rest[0]);
    readStops('interpolate', rest.slice(2));
  }
  if (operator === 'step') {
    require_(
      rest.length >= 4,
      'MALFORMED_INPUT',
      'step needs an input, a first value and stops',
      {},
    );
    readStops('step', rest.slice(2));
  }
  if (operator === 'case') {
    require_(
      rest.length >= 3 && rest.length % 2 === 1,
      'MALFORMED_INPUT',
      'case takes test and value pairs and a fallback',
      { count: rest.length },
    );
  }
  if (operator === 'match') {
    require_(
      rest.length >= 4 && rest.length % 2 === 0,
      'MALFORMED_INPUT',
      'match takes an input, label and value pairs, and a fallback',
      { count: rest.length },
    );
  }
  for (const argument of rest) {
    if (isOperatorCall(argument)) checkExpression(argument);
  }
}

/** Whether a value is an operator call rather than a literal. */
export function isExpression(value: unknown): boolean {
  return isOperatorCall(value);
}
