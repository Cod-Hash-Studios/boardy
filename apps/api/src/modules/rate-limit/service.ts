import { DAY, secondsOf } from "@app/utils/time";
import type { Throttled } from "../../common/errors";
import { countHit, fillMissingBuckets, fillWindows, spendTogether } from "./queries";

export const THROTTLE_KEPT_DAYS = 1;

export interface ThrottleRule {
  /** Shown in `RateLimit-Policy`: lowercase letters, digits and dashes. */
  policy: string;
  limit: number;
  /** Must be shorter than `THROTTLE_KEPT_DAYS`, or the cleanup would reset a live counter. */
  windowSeconds: number;
}

export type ThrottleResult = { allowed: true } | { allowed: false; throttled: Throttled };

/** Keyed by any identifier, not only the client IP, so it holds behind any proxy. */
export async function consumeThrottle(
  key: string,
  rule: ThrottleRule,
  /** What this one counts for, where a rule bounds bytes rather than a number. */
  amount = 1,
): Promise<ThrottleResult> {
  if (rule.windowSeconds >= secondsOf(THROTTLE_KEPT_DAYS * DAY))
    throw new Error(
      `The ${rule.policy} window is shorter than the ${THROTTLE_KEPT_DAYS} day a counter is kept`,
    );
  const row = await countHit(key, rule.windowSeconds, amount);
  if (row.count <= rule.limit) return { allowed: true };
  return {
    allowed: false,
    throttled: {
      policy: rule.policy,
      limit: rule.limit,
      windowSeconds: rule.windowSeconds,
      retryAfterSeconds: row.retryAfterSeconds,
    },
  };
}

/** A token bucket: `burst` held at most, refilled at `perMinute`. A missing row is full. */
export interface BucketRule {
  key: string;
  /** Shown in `RateLimit-Policy`: lowercase letters, digits and dashes. */
  policy: string;
  perMinute: number;
  burst: number;
}

/**
 * Spends one token of every bucket, or none. Spend it before the
 * work's transaction opens, as `consumeThrottle()`: its rows stay locked to its own commit.
 */
export async function spendBuckets(rules: readonly BucketRule[]): Promise<ThrottleResult> {
  const buckets = [...rules]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((rule) => ({ key: rule.key, capacity: rule.burst, perSecond: rule.perMinute / 60 }));
  await fillMissingBuckets(buckets);
  const result = await spendTogether(buckets);
  if (result.spent) return { allowed: true };
  const rule = rules.find((candidate) => candidate.key === result.emptiest) ?? rules[0];
  if (!rule) throw new Error("spendBuckets needs a bucket");
  return {
    allowed: false,
    throttled: {
      policy: rule.policy,
      limit: rule.perMinute,
      windowSeconds: 60,
      retryAfterSeconds: result.waitSeconds,
    },
  };
}

/** For a provider's "wait": refuses every hit on `keys`, on every replica, until the windows reset. */
export async function spendThrottle(keys: readonly string[], rule: ThrottleRule): Promise<void> {
  await fillWindows(keys, rule.limit, rule.windowSeconds);
}
