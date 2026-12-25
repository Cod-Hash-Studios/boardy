import { createHash } from "node:crypto";
import { type ELDHistogram, monitorEventLoopDelay } from "node:perf_hooks";
import { type ErrorCounts, processErrors } from "./error-tally";
import type { RequestCounts } from "./request-tally";
import { sameInConstantTime } from "./secrets";

/**
 * The metrics every process reports to the monitor alike. Each process adds its
 * own status on top. Server-side only.
 */

export const MONITOR_TOKEN_HEADER = "x-monitor-token";

/** the monitor' Stats key. Its `Authorization: Bearer` header is not read. */
export const MONITOR_KEY_HEADER = "x-monitor-key";

/** Hashes both sides first, so a token of another length is refused in constant time. */
export function sameToken(given: string | null | undefined, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return sameInConstantTime(digest(given ?? ""), digest(expected)) && typeof given === "string";
}

let loop: ELDHistogram | null = null;

/**
 * Called again on each read because Bun shares one sampler across histograms,
 * so pg-boss disabling its own stops ours. `enable()` is a no-op when running.
 */
export function watchEventLoop(): void {
  loop ??= monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
}

/**
 * The longest delay since the last read, not the mean. One 200 ms block is a
 * single sample among thousands, so the mean would hide a frozen loop.
 */
function eventLoopLagMs(): number {
  watchEventLoop();
  const histogram = loop as ELDHistogram;
  // Resetting an empty histogram can lose the delay of a tick still blocked.
  if (histogram.count === 0) return 0;
  const longest = histogram.max / 1e6;
  histogram.reset();
  return Math.round(longest * 10) / 10;
}

export interface ProcessMetrics {
  /** `unknown` when the platform passed no `RELEASE`. */
  version: string;
  uptimeSeconds: number;
  memory: { rssMb: number; heapUsedMb: number };
  eventLoopLagMs: number;
  errors: ErrorCounts;
}

const MEGABYTE = 1024 * 1024;

/** One decimal, because a heap just after a collection can hold under one megabyte. */
export function megabytes(bytes: number): number {
  return Math.round((bytes / MEGABYTE) * 10) / 10;
}

export function processMetrics(release: string | undefined): ProcessMetrics {
  const memory = process.memoryUsage();
  return {
    version: release ?? "unknown",
    uptimeSeconds: Math.floor(process.uptime()),
    memory: {
      rssMb: megabytes(memory.rss),
      heapUsedMb: megabytes(memory.heapUsed),
    },
    eventLoopLagMs: eventLoopLagMs(),
    errors: processErrors.read(),
  };
}

/**
 * Built here, not in the route, so the log contract's fixture publishes the
 * same payload the route answers.
 */
export interface ApiMetrics extends ProcessMetrics {
  status: "ok" | "degraded";
  requests: RequestCounts;
  database: { connected: boolean };
}

export function apiMetrics(input: {
  connected: boolean;
  release: string | undefined;
  requests: RequestCounts;
}): ApiMetrics {
  return {
    status: input.connected ? "ok" : "degraded",
    ...processMetrics(input.release),
    requests: input.requests,
    database: { connected: input.connected },
  };
}

export interface QueueDepth {
  depth: number;
  oldestAgeSeconds: number | null;
}

/**
 * `degraded` also when overdue jobs could not be read. the monitor opens an
 * incident on it, the lasting state of what `job overdue` logs once.
 */
export interface WorkerMetrics extends ProcessMetrics {
  status: "ok" | "degraded";
  database: { connected: boolean };
  /** `null` while the jobs do not run or the queue does not answer. */
  queue: QueueDepth | null;
  /** `null` means unknown, never none. */
  overdue: string[] | null;
}

export function workerMetrics(input: {
  connected: boolean;
  running: boolean;
  release: string | undefined;
  queue: QueueDepth | null;
  overdue: string[] | null;
}): WorkerMetrics {
  const healthy = input.connected && input.running && input.overdue?.length === 0;
  return {
    status: healthy ? "ok" : "degraded",
    ...processMetrics(input.release),
    database: { connected: input.connected },
    queue: input.queue,
    overdue: input.overdue,
  };
}
