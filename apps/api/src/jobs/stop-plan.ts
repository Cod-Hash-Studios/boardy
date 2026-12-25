import { SECOND } from "@app/utils/time";

/** Below the host's stop grace. An attempt cut short is retried by the next worker. */
const ATTEMPTS_MS = 25 * SECOND;

/**
 * The worker's stop, 33 s under the host's 35 s grace: 25 s for attempts, 5 s to close pg-boss and the health
 * server, then 3 s of flush. Change both together on another host.
 */
export const WORKER_STOP = {
  attemptsMs: ATTEMPTS_MS,
  stopMs: ATTEMPTS_MS + 8 * SECOND,
  flushMs: 3 * SECOND,
} as const;
