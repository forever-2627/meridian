/**
 * The engine reports every refusal through one error type carrying a stable
 * machine-readable code. Callers switch on `code`; the message is for humans and
 * its wording is not part of the contract.
 *
 * Codes are documented in `docs/errors.md`. A code is never reused for a
 * different condition once it has shipped.
 */
export type GeoErrorCode =
  | 'INVALID_LATITUDE'
  | 'INVALID_LONGITUDE'
  | 'INVALID_ZOOM'
  | 'INVALID_TILE'
  | 'INVALID_BOUNDS'
  | 'INVALID_RESOLUTION'
  | 'EMPTY_GEOMETRY'
  | 'DEGENERATE_GEOMETRY'
  | 'UNSUPPORTED_GEOMETRY'
  | 'UNKNOWN_PROJECTION'
  | 'PROJECTION_DOMAIN'
  | 'NON_CONVERGENT'
  | 'MALFORMED_INPUT'
  | 'UNKNOWN_DATUM'
  | 'NOT_IMPLEMENTED';

export class GeoError extends Error {
  readonly code: GeoErrorCode;
  readonly detail: Readonly<Record<string, unknown>>;

  constructor(code: GeoErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(message);
    this.name = 'GeoError';
    this.code = code;
    this.detail = Object.freeze({ ...detail });
  }
}

/** Narrowing helper: `true` when `value` is a {@link GeoError}, optionally of `code`. */
export function isGeoError(value: unknown, code?: GeoErrorCode): value is GeoError {
  if (!(value instanceof GeoError)) return false;
  return code === undefined || value.code === code;
}

/** Throw a {@link GeoError} unless `condition` holds. */
export function require_(
  condition: boolean,
  code: GeoErrorCode,
  message: string,
  detail: Record<string, unknown> = {},
): asserts condition {
  if (!condition) throw new GeoError(code, message, detail);
}
