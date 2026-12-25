import { MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { env } from "../../config/env";
import { consumeThrottle, spendThrottle, type ThrottleRule } from "../rate-limit";

/*
 * Resend's per-second budget, shared across replicas in two `throttle`
 * counters. `email-auth` is reserved for the emails of a person's own account
 * (`EmailShare`, `./email.ts`), so neither a busy drain nor a flood of
 * invitations delays a sign-in code. `email` is the invitations' and the
 * drain's, and an account email may overflow into it.
 * A counter's key names its second of `clock`, so a test moves the clock
 * instead of waiting.
 */

export interface BudgetClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface EmailBudget {
  perSecond: number;
  authPerSecond: number;
  clock?: BudgetClock;
}

export const SYSTEM_CLOCK: BudgetClock = { now: () => Date.now(), sleep: (ms) => Bun.sleep(ms) };

export function emailBudget(): EmailBudget {
  return {
    perSecond: env.RESEND_SENDS_PER_SECOND,
    authPerSecond: env.RESEND_AUTH_SENDS_PER_SECOND,
  };
}

/** Longer than a second, so a counter never resets within its own second. */
const SECOND_KEPT = secondsOf(MINUTE);

const rules = (budget: EmailBudget): { auth: ThrottleRule; shared: ThrottleRule } => ({
  auth: { policy: "email-auth", limit: budget.authPerSecond, windowSeconds: SECOND_KEPT },
  shared: {
    policy: "email",
    limit: budget.perSecond - budget.authPerSecond,
    windowSeconds: SECOND_KEPT,
  },
});

const secondOf = (budget: EmailBudget) => Math.floor((budget.clock ?? SYSTEM_CLOCK).now() / SECOND);

export async function spendShared(budget: EmailBudget = emailBudget()): Promise<boolean> {
  return (await consumeThrottle(`email:${secondOf(budget)}`, rules(budget).shared)).allowed;
}

/**
 * After Resend's 429, fills the shared counter for each second up to `ms`
 * (at most `SECOND_KEPT`), so every drain waits. `auth`'s reserved share stays free.
 */
export async function pauseDrain(ms: number, budget: EmailBudget = emailBudget()): Promise<void> {
  const first = secondOf(budget);
  const seconds = Math.min(Math.ceil(ms / SECOND), SECOND_KEPT);
  await spendThrottle(
    Array.from({ length: seconds + 1 }, (_, offset) => `email:${first + offset}`),
    rules(budget).shared,
  );
}

/** Its reserved share first, then the shared one. An account email's alone (`./email.ts`). */
export async function spendForAccountEmail(budget: EmailBudget = emailBudget()): Promise<boolean> {
  const { auth, shared } = rules(budget);
  const second = secondOf(budget);
  if ((await consumeThrottle(`email-auth:${second}`, auth)).allowed) return true;
  return (await consumeThrottle(`email:${second}`, shared)).allowed;
}

/** Waits one second between tries, `waits` times at most. */
export async function waitForBudget(
  spend: () => Promise<boolean>,
  waits: number,
  clock: BudgetClock = SYSTEM_CLOCK,
): Promise<boolean> {
  for (let wait = 0; ; wait += 1) {
    if (await spend()) return true;
    if (wait >= waits) return false;
    await clock.sleep(SECOND);
  }
}
