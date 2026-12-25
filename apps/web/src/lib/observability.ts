import type { ApiRequestError } from "@app/data/api-client";
import { accessLevel } from "@app/utils/access-log";
import { describeError } from "@app/utils/describe-error";
import { processErrors } from "@app/utils/error-tally";
import { LOG_MESSAGES } from "@app/utils/log-messages";
import { type Constant, type Level, type LogBase, logRecord } from "@app/utils/log-record";
import { publicEnv } from "@/config/env.public";
import { activeTraceId, reportToTracker } from "./error-tracker";
import { REQUEST_ID_HEADER } from "./request-headers";

/**
 * The web's one way to report a fault. The record has the API's shape, so a log store parses both alike.
 * The writer is the web's own because the API's logger reads the API's environment.
 * With a Sentry DSN built in, each report also goes to the error tracker.
 */

export interface ErrorContext {
  /** Next's error digest, the only id a client boundary can see. */
  digest?: string;
  /** A boundary name, `prefetch` or a route pattern. */
  where?: string;
  method?: string;
  /**
   * On the server, pass the incoming `x-request-id`. Otherwise it falls back to the id of an
   * `ApiRequestError`, then to the page load's `<meta name="request-id">`.
   */
  requestId?: string;
}

function pageRequestId(): string | undefined {
  if (typeof document === "undefined") return undefined;
  return document.querySelector('meta[name="request-id"]')?.getAttribute("content") ?? undefined;
}

/** Read by shape, since `ApiRequestError` may come from another bundle. */
function requestIdOf(error: unknown): string | undefined {
  const value =
    typeof error === "object" && error !== null && "requestId" in error
      ? error.requestId
      : undefined;
  return typeof value === "string" && value !== "" ? value : undefined;
}

const BASE: LogBase = {
  service: "web",
  env: publicEnv.sentry.environment,
  release: publicEnv.sentry.release,
};

function record(level: Level, message: string, fields: Record<string, unknown>) {
  const traceId = activeTraceId();
  return logRecord(level, message, { ...fields, ...(traceId ? { traceId } : {}) }, BASE);
}

/** The message is a constant. What varies goes in `context` or in the error. */
export function reportError<M extends string>(
  message: Constant<M>,
  error: unknown,
  context: ErrorContext = {},
): void {
  // Counted as `errors` in `/internal/metrics`.
  processErrors.note();
  const requestId = context.requestId ?? requestIdOf(error) ?? pageRequestId();
  const written = record("error", message, {
    ...context,
    ...describeError(error),
    ...(requestId ? { requestId } : {}),
  });
  console.error(
    process.env.NODE_ENV === "production" ? JSON.stringify(written) : written.msg,
    process.env.NODE_ENV === "production" ? "" : written,
  );
  reportToTracker(message, error, {
    method: context.method,
    where: context.where,
    digest: context.digest,
    requestId,
  });
}

/**
 * A 4xx the web's server met where it expected an answer: the system working, so never a fault.
 * Written at `warn` with the refusal's status and code, so a page asking what its reader may not
 * stays in view; never counted in `errors` nor sent to the error tracker, so no error alert reads it.
 */
export function reportRefusal<M extends string>(
  message: Constant<M>,
  refusal: Pick<ApiRequestError, "status" | "code" | "message" | "requestId">,
  context: Pick<ErrorContext, "where" | "requestId" | "digest"> = {},
): void {
  const requestId = context.requestId ?? refusal.requestId;
  const written = record("warn", message, {
    ...context,
    status: refusal.status,
    ...(refusal.code ? { code: refusal.code } : {}),
    error: describeError(refusal.message).error,
    ...(requestId ? { requestId } : {}),
  });
  console.warn(
    process.env.NODE_ENV === "production" ? JSON.stringify(written) : written.msg,
    process.env.NODE_ENV === "production" ? "" : written,
  );
}

export interface AccessLine {
  requestId?: string;
  method: string;
  /** Never the query string, which carries OAuth codes and tokens. */
  path: string;
  status: number;
  durationMs: number;
}

/**
 * The access line of a proxied `/api` request, in the API's shape. A drain joins both lines by `requestId`.
 * A call the API never logged, because it was down or too slow, still has the web's line.
 */
export function logRequest(line: AccessLine): void {
  const level = accessLevel(line.status);
  const written = record(level, LOG_MESSAGES.request, { ...line });
  const write = level === "warn" ? console.warn : console.log;
  if (process.env.NODE_ENV === "production") write(JSON.stringify(written));
  else write(written.msg, written);
}

/** React's cancel reason when the browser left mid-render. Nothing on the server failed. */
const CLIENT_LEFT = "The destination stream closed early.";

/**
 * The `onRequestError` hook of `src/instrumentation.ts`. The error may be React's wrapper,
 * and its `digest` is the id the client error boundary shows.
 */
export function reportRequestError(
  error: unknown,
  request: { path: string; method: string; headers: Record<string, string | string[] | undefined> },
  context: { routeType: string; routePath: string },
): void {
  if (error instanceof Error && error.message === CLIENT_LEFT) return;
  const incoming = request.headers[REQUEST_ID_HEADER];
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String(error.digest)
      : undefined;
  // Never `request.path`, which holds the query a person typed.
  const where = `${context.routeType} ${context.routePath}`;
  const said = {
    where,
    ...(typeof incoming === "string" ? { requestId: incoming } : {}),
    ...(digest ? { digest } : {}),
  };
  // `ApiUnavailableError` of a status, as of a public link opened too often.
  const status = error instanceof Error ? error.cause : undefined;
  if (typeof status === "number" && status >= 400 && status < 500) {
    const refusal = { status, message: (error as Error).message };
    reportRefusal("request refused", refusal, said);
    return;
  }
  reportError("request failed", error, { method: request.method, ...said });
}
