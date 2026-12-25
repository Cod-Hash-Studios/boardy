import { stopAnalytics } from "../integrations/posthog";
import { flushTracker } from "../integrations/sentry";
import { log } from "./logger";
import { reportError } from "./observability";

/**
 * How the API and the worker stop on `SIGTERM`:
 *
 * 1. Readiness answers 503, so the platform stops routing.
 * 2. Serving goes on for `drainMs`, the time the platform takes to notice.
 * 3. `stop` lets running work finish, `flush` sends vendor buffers within
 *    `flushMs`, and `close` releases the database.
 *
 * Past `drainMs + stopMs` it exits 1. `flushMs` is a share of `stopMs`, kept
 * for the flush. The sum must stay below the platform's stop grace.
 */
export interface ShutdownPlan {
  name: string;
  drainMs: number;
  /** How long `stop` and `close` may take once the drain is over. */
  stopMs: number;
  markUnready: () => void;
  stop: () => Promise<void>;
  /** Sends vendor buffers, bounded by `flushMs`. */
  flush?: (timeoutMs: number) => Promise<void>;
  flushMs?: number;
  close: () => Promise<void>;
  /** Seams for the tests; the process's own by default. */
  exit?: (code: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

export function createShutdown(plan: ShutdownPlan): (signal: string) => Promise<void> {
  const exit = plan.exit ?? ((code: number) => process.exit(code));
  const sleep = plan.sleep ?? ((ms: number) => Bun.sleep(ms));
  let started = false;
  return async (signal) => {
    if (started) return;
    started = true;
    log.info("stopping", { plan: plan.name, signal, drainMs: plan.drainMs });
    plan.markUnready();
    const forceExit = setTimeout(() => {
      log.error("stop timed out, exiting", { plan: plan.name });
      exit(1);
    }, plan.drainMs + plan.stopMs);
    try {
      await sleep(plan.drainMs);
      await (plan.flush ? within(plan.stop(), plan.stopMs - (plan.flushMs ?? 0)) : plan.stop());
      if (plan.flush) {
        const flushMs = plan.flushMs ?? 0;
        await Promise.race([plan.flush(flushMs).catch(() => undefined), sleep(flushMs)]);
      }
      await plan.close();
      clearTimeout(forceExit);
      exit(0);
    } catch (error) {
      clearTimeout(forceExit);
      reportError("stop failed", error, { fatal: true });
      exit(1);
    }
  };
}

/** Flushes Sentry and PostHog side by side, so one failing does not block the other. */
export async function flushVendors(timeoutMs: number): Promise<void> {
  await Promise.allSettled([flushTracker(timeoutMs), stopAnalytics(timeoutMs)]);
}

/** `work`, or a failure once `ms` passed. */
async function within(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the stop outlasted its ${ms} ms`)), ms);
  });
  try {
    await Promise.race([work, bound]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `shutdown` on the signals a platform and a terminal send. */
export function stopOnSignals(shutdown: (signal: string) => Promise<void>): void {
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}
