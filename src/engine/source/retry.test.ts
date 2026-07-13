import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ATTEMPTS,
  DEFAULT_BASE_MS,
  DEFAULT_CEILING_MS,
  backoffFor,
  backoffSchedule,
  jitteredBackoff,
  nextAttempt,
  worstCaseDelay,
  worthRetrying,
} from './retry.js';

/** A random source that yields a fixed series, so a schedule can be checked. */
function fixed(values: readonly number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length] as number;
}

describe('backoffFor', () => {
  it('doubles with each attempt', () => {
    expect(backoffFor(0, { base: 100 })).toBe(100);
    expect(backoffFor(1, { base: 100 })).toBe(200);
    expect(backoffFor(2, { base: 100 })).toBe(400);
    expect(backoffFor(3, { base: 100 })).toBe(800);
  });

  it('stops at the ceiling', () => {
    expect(backoffFor(20, { base: 100, ceiling: 5000 })).toBe(5000);
  });

  it('reaches the ceiling and stays there', () => {
    const options = { base: 100, ceiling: 400 };
    expect(backoffFor(2, options)).toBe(400);
    expect(backoffFor(3, options)).toBe(400);
  });

  it('would run away without one', () => {
    // Twenty uncapped doublings from a quarter second is over three days.
    expect(DEFAULT_BASE_MS * 2 ** 20).toBeGreaterThan(DEFAULT_CEILING_MS * 1000);
  });

  it('refuses an attempt that does not count from zero', () => {
    expect(() => backoffFor(-1)).toThrow(/counts from zero/);
    expect(() => backoffFor(1.5)).toThrow(/counts from zero/);
  });

  it('refuses a ceiling below its base', () => {
    expect(() => backoffFor(0, { base: 100, ceiling: 50 })).toThrow(/ceiling/);
  });
});

describe('jitteredBackoff', () => {
  it('is the whole interval at the top of the range', () => {
    expect(jitteredBackoff(2, fixed([0.999999]), { base: 100 })).toBeCloseTo(400, 3);
  });

  it('is nothing at the bottom of it', () => {
    expect(jitteredBackoff(2, fixed([0]), { base: 100 })).toBe(0);
  });

  it('spreads over the whole interval rather than the top half of it', () => {
    // Half-jitter would floor at 200 here, and a herd retrying together stays a
    // herd; full jitter reaches down to nothing.
    expect(jitteredBackoff(1, fixed([0.1]), { base: 100 })).toBeCloseTo(20, 9);
  });

  it('gives the same schedule to the same random source', () => {
    const values = [0.3, 0.7, 0.1];
    expect(backoffSchedule(fixed(values))).toEqual(backoffSchedule(fixed(values)));
  });

  it('refuses a random source that does not return a fraction below one', () => {
    expect(() => jitteredBackoff(0, fixed([1]))).toThrow(/fraction/);
    expect(() => jitteredBackoff(0, fixed([-0.1]))).toThrow(/fraction/);
  });
});

describe('backoffSchedule', () => {
  it('has one wait fewer than there are attempts', () => {
    expect(backoffSchedule(fixed([0.5]), { attempts: 4 })).toHaveLength(3);
    expect(backoffSchedule(fixed([0.5]), { attempts: 1 })).toHaveLength(0);
  });

  it('grows through the schedule', () => {
    const waits = backoffSchedule(fixed([0.9]), { base: 100, attempts: 5 });
    for (let i = 1; i < waits.length; i += 1) {
      expect(waits[i] as number).toBeGreaterThan(waits[i - 1] as number);
    }
  });

  it('refuses a request that is never attempted', () => {
    expect(() => backoffSchedule(fixed([0.5]), { attempts: 0 })).toThrow(/at least once/);
  });
});

describe('worthRetrying', () => {
  it('retries a server that is briefly unwell', () => {
    for (const status of [500, 502, 503, 504]) expect(worthRetrying(status)).toBe(true);
  });

  it('retries a request that was throttled or timed out', () => {
    for (const status of [408, 425, 429]) expect(worthRetrying(status)).toBe(true);
  });

  it('does not retry a missing tile', () => {
    expect(worthRetrying(404)).toBe(false);
  });

  it('does not retry a refusal', () => {
    for (const status of [401, 403]) expect(worthRetrying(status)).toBe(false);
  });

  it('does not retry a success', () => {
    for (const status of [200, 204, 304]) expect(worthRetrying(status)).toBe(false);
  });
});

describe('nextAttempt', () => {
  it('gives up on a status not worth retrying, however early', () => {
    expect(nextAttempt(0, 404, fixed([0.5]))).toBeNull();
  });

  it('gives up once the attempts are spent', () => {
    expect(nextAttempt(DEFAULT_ATTEMPTS - 1, 503, fixed([0.5]))).toBeNull();
  });

  it('gives up rather than asking for a wait of nothing', () => {
    // Null and a zero wait must not be confused: zero means try again now.
    const last = nextAttempt(2, 503, fixed([0]), { attempts: 3 });
    expect(last).toBeNull();
    expect(nextAttempt(0, 503, fixed([0]), { attempts: 3 })?.waitMs).toBe(0);
  });

  it('counts the attempts up', () => {
    expect(nextAttempt(0, 503, fixed([0.5]))?.attempt).toBe(1);
    expect(nextAttempt(1, 503, fixed([0.5]))?.attempt).toBe(2);
  });

  it('says when it is on the last one', () => {
    expect(nextAttempt(0, 503, fixed([0.5]), { attempts: 3 })?.final).toBe(false);
    expect(nextAttempt(1, 503, fixed([0.5]), { attempts: 3 })?.final).toBe(true);
  });
});

describe('worstCaseDelay', () => {
  it('is the sum of the unjittered waits', () => {
    expect(worstCaseDelay({ base: 100, attempts: 4 })).toBe(100 + 200 + 400);
  });

  it('is nothing when there is only one attempt', () => {
    expect(worstCaseDelay({ attempts: 1 })).toBe(0);
  });

  it('stays inside a minute on the defaults', () => {
    expect(worstCaseDelay()).toBeLessThan(60000);
  });
});
