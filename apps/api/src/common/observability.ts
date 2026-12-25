import { describeError } from "@app/utils/describe-error";
import { processErrors } from "@app/utils/error-tally";
import type { Constant } from "@app/utils/log-record";
import { flushTracker, reportToTracker, type TrackerTags } from "../integrations/sentry";
import { logContext } from "./log-context";
import { log } from "./logger";

/**
 * The one way to report a fault. Each report is counted for the metrics,
 * logged, and sent to Sentry when `SENTRY_DSN` is set. The env loader cannot
 * use it, since the logger reads the env.
 *
 * Every record carries the work's context (`./log-context.ts`), plus:
 *   - the message and the cause, where Drizzle puts the real failure;
 *   - the SQL without its bound parameters, which may hold a bearer token;
 *   - a `fingerprint`, to count one fault rather than one message.
 */

export interface ErrorContext {
  requestId?: string;
  method?: string;
  path?: string;
  status?: number;
  userId?: string;
  organizationId?: string;
  job?: string;
  /** pg-boss's run id, which its retries keep. */
  jobId?: string;
  /** 1 for the first. */
  attempt?: number;
  /** For an overdue job. Absent when no run ever succeeded. */
  lastSucceededAt?: string;
  /** For an overdue job. */
  overdueSince?: string;
  /**
   * What the report is about when one message covers several, such as a
   * cleanup task's label. A name from the code, never user input.
   */
  subject?: string;
  /** The process is about to die. */
  fatal?: boolean;
}

/**
 * A stable grouping key: the error's name, its first own stack frame and its
 * cause's code. Never the message, which holds varying ids, nor the path, so
 * one bug reached through two routes groups as one.
 */
export function fingerprint(error: unknown): string {
  const err = error instanceof Error ? error : undefined;
  const frame =
    err?.stack
      ?.split("\n")
      .slice(1)
      .find((line) => line.includes("/src/") && !line.includes("node_modules"))
      ?.trim() ?? "";
  const causeCode = (err?.cause as { code?: string } | undefined)?.code ?? "";
  return hash(`${err?.name ?? typeof error}|${frame}|${causeCode}`);
}

/** FNV-1a, 32 bits, hex. Short, stable across processes, and not a dependency. */
function hash(input: string): string {
  let value = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    value ^= input.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(16).padStart(8, "0");
}

/**
 * The error scrubbed by `describeError()`, safe to keep outside the logs.
 * Thrown instead of the raw error wherever a vendor stores what is thrown,
 * as pg-boss does in a job's `output`.
 */
export function storableError(error: unknown): Error {
  const described = describeError(error);
  const message = [described.error, described.cause]
    .filter((part): part is string => typeof part === "string")
    .join(" — caused by: ");
  const stored = new Error(message);
  stored.stack = typeof described.stack === "string" ? described.stack : message;
  return stored;
}

/** The message is a constant. What varies goes in `context` or in the error, which is scrubbed. */
export function reportError<M extends string>(
  message: Constant<M>,
  error: unknown,
  context: ErrorContext = {},
): void {
  // The metrics' `errors` count.
  processErrors.note();
  const grouping = fingerprint(error);
  log.error(message as Constant<"report">, {
    ...context,
    ...describeError(error),
    fingerprint: grouping,
  });
  const { fatal = false, path, ...tags } = context;
  reportToTracker(
    message,
    trackedError(error),
    {
      ...(logContext() as TrackerTags),
      ...tags,
      ...(path ? { path } : {}),
      fingerprint: grouping,
    },
    fatal,
  );
}

/** `storableError()`, keeping the error's own name. */
function trackedError(error: unknown): Error {
  const stored = storableError(error);
  if (error instanceof Error) stored.name = error.name;
  return stored;
}

/** How long a crash waits for its report to reach the tracker. */
const CRASH_FLUSH_MS = 2_000;

/**
 * Reports unhandled rejections and uncaught exceptions as structured records.
 * An uncaught exception still exits: installing a handler removes Bun's
 * default exit, and the process state is undefined after one.
 */
export function installCrashReporting(): void {
  process.on("unhandledRejection", (reason) => {
    reportError("unhandled rejection", reason, { fatal: false });
  });
  process.on("uncaughtException", (error) => {
    reportError("uncaught exception", error, { fatal: true });
    // The tracker sends asynchronously, so wait briefly before exiting.
    void flushTracker(CRASH_FLUSH_MS).finally(() => process.exit(1));
  });
}
