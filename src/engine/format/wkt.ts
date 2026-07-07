import { require_ } from '../core/errors.js';
import { roundOrdinate, DEFAULT_PRECISION } from './geojson.js';
import {
  GEOMETRY_TYPES,
  geometry as buildGeometry,
  isEmptyGeometry,
  positionsOf,
  type Geometry,
  type GeometryType,
  type Position,
} from './geometry.js';

/** How many ordinates a geometry's positions carry, and what the header says. */
export type Dimension = 'XY' | 'XYZ' | 'XYM' | 'XYZM';

const TYPE_KEYWORDS: ReadonlyMap<string, GeometryType> = new Map(
  GEOMETRY_TYPES.map((type) => [type.toUpperCase(), type]),
);

/** The ordinates a dimension carries, of which the measure is read and discarded. */
function ordinatesOf(dimension: Dimension): { spatial: number; measure: boolean } {
  switch (dimension) {
    case 'XY':
      return { spatial: 2, measure: false };
    case 'XYZ':
      return { spatial: 3, measure: false };
    case 'XYM':
      return { spatial: 2, measure: true };
    case 'XYZM':
      return { spatial: 3, measure: true };
  }
}

/**
 * A reader that keeps its place, so every error can say where it was found.
 *
 * A column of well-known text is usually long and machine-written, and
 * "expected a comma" says nothing useful about eleven kilobytes of it without
 * an offset to go with it.
 */
class Scanner {
  private at = 0;

  constructor(private readonly text: string) {}

  get offset(): number {
    return this.at;
  }

  fail(message: string): never {
    require_(false, 'MALFORMED_INPUT', message, {
      offset: this.at,
      near: this.text.slice(Math.max(0, this.at - 12), this.at + 12),
    });
  }

  skipSpace(): void {
    while (this.at < this.text.length && /\s/.test(this.text[this.at] as string)) this.at += 1;
  }

  atEnd(): boolean {
    this.skipSpace();
    return this.at >= this.text.length;
  }

  /** Take the next literal if it is there, and report whether it was. */
  take(literal: string): boolean {
    this.skipSpace();
    if (this.text.slice(this.at, this.at + literal.length).toUpperCase() !== literal) return false;
    this.at += literal.length;
    return true;
  }

  expect(literal: string): void {
    if (!this.take(literal)) this.fail(`expected ${literal}`);
  }

  /** Take a run of letters, which is how both a type name and a suffix arrive. */
  word(): string {
    this.skipSpace();
    const start = this.at;
    while (this.at < this.text.length && /[A-Za-z]/.test(this.text[this.at] as string)) {
      this.at += 1;
    }
    return this.text.slice(start, this.at).toUpperCase();
  }

  number(): number {
    this.skipSpace();
    const rest = this.text.slice(this.at);
    const match = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(rest);
    if (match === null) this.fail('expected a number');
    this.at += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value)) this.fail('expected a finite number');
    return value;
  }
}

/**
 * Read one position of the stated dimension.
 *
 * Ordinates are separated by whitespace and positions by commas. That is the
 * trap in the format: `POINT (30, 10)` is not a point with two ordinates, it is
 * a syntax error, and reading 30 and guessing the rest would hide it.
 */
function readPosition(scanner: Scanner, dimension: Dimension): readonly number[] {
  const { spatial, measure } = ordinatesOf(dimension);
  const values: number[] = [];
  for (let i = 0; i < spatial; i += 1) values.push(scanner.number());
  if (measure) scanner.number();
  return values;
}

function readPositions(scanner: Scanner, dimension: Dimension): (readonly number[])[] {
  scanner.expect('(');
  const found: (readonly number[])[] = [readPosition(scanner, dimension)];
  while (scanner.take(',')) found.push(readPosition(scanner, dimension));
  scanner.expect(')');
  return found;
}

function readGroups(scanner: Scanner, dimension: Dimension): (readonly number[])[][] {
  scanner.expect('(');
  const found: (readonly number[])[][] = [readPositions(scanner, dimension)];
  while (scanner.take(',')) found.push(readPositions(scanner, dimension));
  scanner.expect(')');
  return found;
}

function readBody(scanner: Scanner, type: GeometryType, dimension: Dimension): Geometry {
  if (scanner.take('EMPTY')) return buildGeometry(type, []);
  switch (type) {
    case 'Point': {
      scanner.expect('(');
      const value = readPosition(scanner, dimension);
      scanner.expect(')');
      return buildGeometry(type, value);
    }
    case 'LineString':
      return buildGeometry(type, readPositions(scanner, dimension));
    case 'MultiPoint': {
      // Both forms are in the wild: bare positions, and each wrapped in its own
      // brackets. Neither is more correct than the other.
      scanner.expect('(');
      const found: (readonly number[])[] = [];
      do {
        if (scanner.take('(')) {
          found.push(readPosition(scanner, dimension));
          scanner.expect(')');
        } else {
          found.push(readPosition(scanner, dimension));
        }
      } while (scanner.take(','));
      scanner.expect(')');
      return buildGeometry(type, found);
    }
    case 'Polygon':
    case 'MultiLineString':
      return buildGeometry(type, readGroups(scanner, dimension));
    case 'MultiPolygon': {
      scanner.expect('(');
      const found: (readonly number[])[][][] = [readGroups(scanner, dimension)];
      while (scanner.take(',')) found.push(readGroups(scanner, dimension));
      scanner.expect(')');
      return buildGeometry(type, found);
    }
    case 'GeometryCollection': {
      scanner.expect('(');
      const found: Geometry[] = [readTagged(scanner)];
      while (scanner.take(',')) found.push(readTagged(scanner));
      scanner.expect(')');
      return buildGeometry(type, found);
    }
  }
}

function readTagged(scanner: Scanner): Geometry {
  const keyword = scanner.word();
  const type = TYPE_KEYWORDS.get(keyword);
  if (type === undefined) {
    scanner.fail(keyword.length === 0 ? 'expected a geometry type' : `unknown type ${keyword}`);
  }
  let dimension: Dimension = 'XY';
  if (scanner.take('ZM')) dimension = 'XYZM';
  else if (scanner.take('Z')) dimension = 'XYZ';
  else if (scanner.take('M')) dimension = 'XYM';
  return readBody(scanner, type, dimension);
}

/** Read one geometry from well-known text, refusing anything after it. */
export function parseWKT(text: string): Geometry {
  const scanner = new Scanner(text);
  const value = readTagged(scanner);
  if (!scanner.atEnd()) scanner.fail('unexpected text after the geometry');
  return value;
}

function formatOrdinate(value: number, precision: number): string {
  const rounded = roundOrdinate(value, precision);
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function writePosition(value: Position, precision: number): string {
  return value.map((ordinate) => formatOrdinate(ordinate, precision)).join(' ');
}

function writePositions(values: readonly Position[], precision: number): string {
  return `(${values.map((value) => writePosition(value, precision)).join(', ')})`;
}

function writeGroups(groups: readonly (readonly Position[])[], precision: number): string {
  return `(${groups.map((group) => writePositions(group, precision)).join(', ')})`;
}

function writeBody(value: Geometry, precision: number): string {
  switch (value.type) {
    case 'Point':
      return `(${writePosition(value.coordinates as Position, precision)})`;
    case 'LineString':
    case 'MultiPoint':
      return writePositions(value.coordinates, precision);
    case 'Polygon':
    case 'MultiLineString':
      return writeGroups(value.coordinates, precision);
    case 'MultiPolygon':
      return `(${value.coordinates.map((polygon) => writeGroups(polygon, precision)).join(', ')})`;
    case 'GeometryCollection':
      return `(${value.geometries.map((member) => writeWKT(member, precision)).join(', ')})`;
  }
}

/**
 * The header suffix for a geometry, from the ordinates its positions carry.
 *
 * The header stands for the whole geometry, so every position under it has to
 * agree with it. Reading the dimension off the first position found and
 * assuming the rest match writes a `Z` header over two-ordinate positions, or
 * drops the elevation of every position after the first, and both come back
 * out of a round trip as a geometry that never went in. A geometry whose
 * positions disagree has no header that is true of all of it and is refused.
 *
 * Positions contribute regardless of how deeply they are nested, so a
 * collection takes the dimension its members require and disagreement between
 * two members is caught as readily as disagreement within one.
 */
export function dimensionOf(value: Geometry): Dimension {
  const positions = positionsOf(value);
  let spatial: number | null = null;
  for (const [index, position] of positions.entries()) {
    if (spatial === null) {
      spatial = position.length;
      continue;
    }
    require_(
      position.length === spatial,
      'UNSUPPORTED_GEOMETRY',
      'a geometry whose positions carry different numbers of ordinates has no header',
      { index, expected: spatial, found: position.length },
    );
  }
  return spatial === 3 ? 'XYZ' : 'XY';
}

/**
 * Write a geometry as well-known text.
 *
 * Rings are written in the order they are held and winding is not corrected,
 * for the same reason the GeoJSON writer leaves them alone.
 */
export function writeWKT(value: Geometry, precision: number = DEFAULT_PRECISION): string {
  const keyword = value.type.toUpperCase();
  if (isEmptyGeometry(value)) return `${keyword} EMPTY`;
  const dimension = dimensionOf(value);
  const suffix = dimension === 'XYZ' ? ' Z' : '';
  return `${keyword}${suffix} ${writeBody(value, precision)}`;
}
