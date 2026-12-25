import { describe, expect, it } from "bun:test";
import { SECOND } from "@app/utils/time";
import { retryDelayOf } from "../../../../src/integrations/pg-boss";
import { MAX_HONOURED_WAIT_MS, throttleWaitMs } from "../../../../src/modules/ai/jobs";

/** A throttled attempt waits only what its own retry delay does not cover of `Retry-After`, capped. */
const policy = (retryDelaySeconds: number, backoff: boolean) => ({
  retries: 3 as const,
  retryDelaySeconds,
  backoff,
  timeoutSeconds: 120,
});

describe("a throttled attempt's wait", () => {
  it("covers what the retry's delay leaves of Retry-After: 60, capped", () => {
    const retryAfter = 60 * SECOND;
    // No delay of its own: the whole wait, capped.
    expect(throttleWaitMs(retryAfter, policy(0, false), 1)).toBe(MAX_HONOURED_WAIT_MS);
    expect(throttleWaitMs(1_500, policy(0, true), 1)).toBe(500);
    // A 50 s delay covers all but 10 s.
    expect(throttleWaitMs(retryAfter, policy(50, false), 1)).toBe(10 * SECOND);
    // Backoff from 30 s: the second retry waits at least 60 s, which covers it.
    expect(throttleWaitMs(retryAfter, policy(30, true), 2)).toBe(0);
    expect(throttleWaitMs(retryAfter, policy(30, true), 1)).toBe(MAX_HONOURED_WAIT_MS);
  });

  it("reads pg-boss's least delay before each retry", () => {
    expect(retryDelayOf(policy(30, false), 3)).toBe(30 * SECOND);
    expect(retryDelayOf(policy(0, false), 1)).toBe(0);
    // Backoff waits a second at least.
    expect(retryDelayOf(policy(0, true), 2)).toBe(2 * SECOND);
    expect([1, 2, 3].map((attempt) => retryDelayOf(policy(30, true), attempt))).toEqual([
      30 * SECOND,
      60 * SECOND,
      120 * SECOND,
    ]);
  });
});
