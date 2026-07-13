import { require_ } from '../core/errors.js';

/** How a failed request should be retried. */
export interface BackoffOptions {
  /** The first wait, in milliseconds. */
  readonly base?: number;
  /** The longest any single wait may be. */
  readonly ceiling?: number;
  /** How many times to try in total, the first attempt included. */
  readonly attempts?: number;
}

export const DEFAULT_BASE_MS = 250;
export const DEFAULT_CEILING_MS = 30000;
export const DEFAULT_ATTEMPTS = 4;

/**
 * The wait before an attempt, before any jitter is applied.
 *
 * Doubling, capped. The cap is what keeps a long outage from producing waits
 * measured in hours: an uncapped exponential reaches a day inside twenty
 * attempts, and by then the map has been closed and reopened several times.
 */
export function backoffFor(attempt: number, options: BackoffOptions = {}): number {
  require_(
    Number.isInteger(attempt) && attempt >= 0,
    'MALFORMED_INPUT',
    'an attempt number counts from zero',
    { attempt },
  );
  const base = options.base ?? DEFAULT_BASE_MS;
  const ceiling = options.ceiling ?? DEFAULT_CEILING_MS;
  require_(
    Number.isFinite(base) && base > 0 && Number.isFinite(ceiling) && ceiling >= base,
    'MALFORMED_INPUT',
    'a backoff needs a positive base and a ceiling at or above it',
    { base, ceiling },
  );
  return Math.min(ceiling, base * Math.pow(2, attempt));
}

/**
 * The wait with full jitter: anywhere from nothing to the whole interval.
 *
 * Full jitter rather than a fraction of the interval, because the failure being
 * defended against is a hundred tiles failing at once and then retrying
 * together. Half-jitter still leaves half the wait in lockstep, so the herd
 * arrives as a slightly wider herd.
 *
 * The random source is passed in, so a caller that needs the same schedule twice
 * can have it.
 */
export function jitteredBackoff(
  attempt: number,
  random: () => number,
  options: BackoffOptions = {},
): number {
  const value = random();
  require_(
    Number.isFinite(value) && value >= 0 && value < 1,
    'MALFORMED_INPUT',
    'a random source gives a fraction from zero up to one',
    { value },
  );
  return backoffFor(attempt, options) * value;
}

/** The whole schedule of waits for one request, in order. */
export function backoffSchedule(
  random: () => number,
  options: BackoffOptions = {},
): readonly number[] {
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS;
  require_(
    Number.isInteger(attempts) && attempts >= 1,
    'MALFORMED_INPUT',
    'a request is attempted at least once',
    { attempts },
  );
  const waits: number[] = [];
  for (let i = 0; i + 1 < attempts; i += 1) waits.push(jitteredBackoff(i, random, options));
  return waits;
}

/**
 * Whether a failed request is worth trying again.
 *
 * A missing tile is not: the pyramid is sparse at its edges and a source that
 * has no tile there will go on having none, so retrying turns every coastline
 * into a burst of requests that can only fail. A refusal is not either, since
 * the credentials will not improve on their own. What is worth retrying is a
 * server that is briefly unwell, or a request that was throttled.
 */
export function worthRetrying(status: number): boolean {
  if (status === 408 || status === 425 || status === 429) return true;
  return status >= 500 && status < 600;
}

/** A request's state as it is being retried. */
export interface Attempt {
  readonly attempt: number;
  readonly waitMs: number;
  readonly final: boolean;
}

/**
 * What to do after a failure: wait this long and try again, or give up.
 *
 * Null rather than a wait of zero for the give-up case. A zero wait reads as
 * "try again immediately", which is the opposite of what is meant, and the two
 * are easy to confuse in a scheduler that only looks at the number.
 */
export function nextAttempt(
  attempt: number,
  status: number,
  random: () => number,
  options: BackoffOptions = {},
): Attempt | null {
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS;
  if (!worthRetrying(status)) return null;
  if (attempt + 1 >= attempts) return null;
  return {
    attempt: attempt + 1,
    waitMs: jitteredBackoff(attempt, random, options),
    final: attempt + 2 >= attempts,
  };
}

/** The total time a whole schedule can take at worst, ignoring the requests themselves. */
export function worstCaseDelay(options: BackoffOptions = {}): number {
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS;
  let total = 0;
  for (let i = 0; i + 1 < attempts; i += 1) total += backoffFor(i, options);
  return total;
}
