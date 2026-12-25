import {
  type AnsweredCode,
  type ApiIssue,
  type CodeOfStatus,
  type ErrorCode,
  type ErrorStatus,
  PROBLEM_CONTENT_TYPE,
  problemDetails,
} from "@app/types";
import { LOG_MESSAGES } from "@app/utils/log-messages";
import { SECOND, secondsOf } from "@app/utils/time";
import type { Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { isContention, sqlstateOf } from "../db/sqlstate";
import type { HonoEnv } from "../types";
import { AppError, issueAt, SESSION_CHALLENGE } from "./errors";
import { PROBLEM_CODE } from "./logger";
import { reportError } from "./observability";

/**
 * A foreign-key violation. On a delete or change, a dependent row exists: 409.
 * On a creation, a referenced row is missing: 400 on the body, since the
 * constraint names a column, not the field the client sent.
 */
const REMOVES = new Set(["DELETE", "PATCH"]);
const DEPENDENT_EXISTS = "Another record depends on this one: remove or reassign it first";
const REFERENCE_MISSING = "A record this request refers to does not exist";

function foreignKeyError(method: string): AppError {
  if (REMOVES.has(method)) return new AppError(DEPENDENT_EXISTS, "CONFLICT");
  return new AppError(REFERENCE_MISSING, "VALIDATION_ERROR", {
    issues: [issueAt("body", [], REFERENCE_MISSING)],
  });
}

/**
 * The Postgres errors a caller can provoke, by SQLSTATE. A message match would
 * break: messages are localised and name constraints a fork will rename.
 */
const INTEGRITY: Record<string, (method: string) => AppError> = {
  // unique_violation
  "23505": () => new AppError("Already exists", "CONFLICT"),
  // foreign_key_violation
  "23503": foreignKeyError,
  // invalid_text_representation: a backstop for a route or a Better Auth
  // endpoint that passes a malformed uuid, enum or number unchecked.
  "22P02": () => new AppError("Invalid value", "VALIDATION_ERROR"),
  // The same backstop for a value out of its type's range: datetime_field_overflow
  // (a 30 February), invalid_datetime_format, numeric_value_out_of_range.
  "22008": () => new AppError("Invalid value", "VALIDATION_ERROR"),
  "22007": () => new AppError("Invalid value", "VALIDATION_ERROR"),
  "22003": () => new AppError("Invalid value", "VALIDATION_ERROR"),
};

function integrityError(err: unknown, method: string): AppError | null {
  const sqlstate = sqlstateOf(err);
  return sqlstate ? (INTEGRITY[sqlstate]?.(method) ?? null) : null;
}

/**
 * The codes this handler may answer on any route. `completeDocument()` adds
 * them to every operation, and a unit test holds the handler to this list.
 */
export const HANDLER_ANSWERS = [
  "INTERNAL_ERROR",
  "SERVICE_UNAVAILABLE",
  "VALIDATION_ERROR",
  "CONFLICT",
] as const satisfies readonly AnsweredCode[];

/** How long a request that lost a race for a lock waits before it is sent again. */
const RETRY_CONTENTION_AFTER = SECOND;

/**
 * A transaction aborted for a lock answers 503 with `Retry-After`: the same
 * request may pass in a moment. Its `Idempotency-Key` is freed, since the
 * aborted transaction left nothing behind.
 */
function contentionError(err: unknown): AppError | null {
  if (!isContention(err)) return null;
  return new AppError("The database aborted the transaction for a lock", "SERVICE_UNAVAILABLE", {
    headers: { "Retry-After": String(secondsOf(RETRY_CONTENTION_AFTER)) },
  });
}

/** The code for a framework's refusal, which has only a status. Others fall back to `HTTP_ERROR`. */
const CODE_FOR_STATUS: { [S in ErrorStatus]?: CodeOfStatus<S> } = {
  400: "VALIDATION_ERROR",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  405: "METHOD_NOT_ALLOWED",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  429: "RATE_LIMITED",
};

export function codeForStatus(status: number): ErrorCode {
  return CODE_FOR_STATUS[status as ErrorStatus] ?? "HTTP_ERROR";
}

/**
 * Checked by name, since there are two `APIError` classes. A numeric
 * `statusCode` alone is not enough: this branch shows the error's message,
 * and any error can carry a `statusCode`.
 */
function isBetterAuthApiError(
  err: Error,
): err is Error & { statusCode: number; headers?: HeadersInit; body?: { message?: string } } {
  return (
    err.name === "APIError" && typeof (err as { statusCode?: unknown }).statusCode === "number"
  );
}

/** Reports a 5xx and returns the status, so no branch answers 5xx unrecorded. */
function logIfServerFault(c: Context, status: number, err: Error): number {
  if (status >= 500) {
    reportError("upstream error", err, {
      method: c.req.method,
      path: c.req.path,
      status,
    });
  }
  return status;
}

/** Anything outside the range `c.body` accepts would throw out of the handler itself. */
function contentfulStatus(status: number): number {
  return status >= 200 && status <= 599 ? status : 500;
}

/** What a client is told of a fault: its code, never its message. */
const FAULT_DETAIL = "Internal server error";

/** Answers a Problem Details body. Every error leaves the API through here. */
export function problem(
  c: Context,
  input: {
    code: ErrorCode;
    detail: string;
    status?: number;
    issues?: ApiIssue[];
    /** The agent door's bearer challenge, where it refused; a session's otherwise. */
    challenge?: string;
  },
): Response {
  const body = problemDetails({ ...input, requestId: c.get("requestId") as string | undefined });
  // The access line names the code it answered (`requestLogger()`).
  c.set(PROBLEM_CODE, body.code);
  return c.body(JSON.stringify(body), body.status as ContentfulStatusCode, {
    "Content-Type": PROBLEM_CONTENT_TYPE,
    // A 401 names how to authenticate (RFC 9110, section 15.5.2), whoever refused.
    ...(body.status === 401 ? { "WWW-Authenticate": input.challenge ?? SESSION_CHALLENGE } : {}),
  });
}

function answer(c: Context, err: AppError, isServerFault: boolean): Response {
  for (const [name, value] of Object.entries(err.options.headers ?? {})) c.header(name, value);
  const challenge = err.options.headers?.["WWW-Authenticate"];
  return problem(c, {
    ...(challenge ? { challenge } : {}),
    code: err.code,
    detail: isServerFault ? FAULT_DETAIL : err.message,
    ...(isServerFault ? {} : { issues: err.options.issues }),
  });
}

/**
 * Global error handler, answering Problem Details:
 *   - `AppError`: its code, status, issues and headers.
 *   - Better Auth `APIError`: its own status, so a 429 stays a 429.
 *   - `HTTPException`: from Hono middlewares (csrf, body limit).
 *   - anything else: 500, logged, message hidden.
 */
export function errorHandler(err: Error, c: Context): Response {
  if (err instanceof AppError) {
    // A 5xx message can name hosts and queries, so it is logged, not answered.
    const isServerFault = err.statusCode >= 500;
    if (isServerFault) {
      reportError("application error", err, {
        method: c.req.method,
        path: c.req.path,
        status: err.statusCode,
      });
    }
    return answer(c, err, isServerFault);
  }

  // Keep Better Auth's status: the client retries 5xx, never 4xx.
  if (isBetterAuthApiError(err)) {
    const status = logIfServerFault(c, contentfulStatus(err.statusCode), err);
    // `Retry-After` lives on the error's own headers.
    for (const [name, value] of new Headers(err.headers ?? {})) c.header(name, value);
    return problem(c, {
      code: codeForStatus(status),
      status,
      detail: status < 500 ? (err.body?.message ?? err.message) : FAULT_DETAIL,
    });
  }

  if (err instanceof HTTPException) {
    const status = logIfServerFault(c, contentfulStatus(err.status), err);
    return problem(c, {
      code: codeForStatus(status),
      status,
      // Hidden at 5xx: an upstream message can name hosts and credentials.
      detail: status < 500 ? err.message || "Request rejected" : FAULT_DETAIL,
    });
  }

  // Only errors a caller can cause are translated. A check or not-null
  // violation is our bug and falls through to the 500 with its stack.
  const integrity = integrityError(err, c.req.method);
  if (integrity) return answer(c, integrity, false);

  // Reported: a deadlock or lock timeout points at a lock-order or long-transaction bug.
  const contention = contentionError(err);
  if (contention) {
    reportError("database contention", err, {
      method: c.req.method,
      path: c.req.path,
      status: contention.statusCode,
    });
    return answer(c, contention, true);
  }

  reportError(LOG_MESSAGES.unhandledError, err, {
    method: c.req.method,
    path: c.req.path,
    status: 500,
  });
  return problem(c, { code: "INTERNAL_ERROR", detail: FAULT_DETAIL });
}

/** The methods `Allow` lists, in this order. */
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

/** A route's path as a pattern: `:id` one segment, `*` the rest. */
function patternOf(path: string): RegExp {
  const source = path
    .split("/")
    .map((step) =>
      step === "*"
        ? ".*"
        : step.startsWith(":")
          ? "[^/]+"
          : step.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${source}$`);
}

/**
 * The methods served at a path, ignoring middleware. `HEAD` comes with `GET`
 * as Hono answers it, plus `OPTIONS`. Empty for a path not served.
 */
export function allowedMethods(app: Hono<HonoEnv>, path: string): string[] {
  const served = new Set(
    app.routes
      .filter((route) => route.method !== "ALL" && patternOf(route.path).test(path))
      .map((route) => route.method),
  );
  if (served.size === 0) return [];
  if (served.has("GET")) served.add("HEAD");
  served.add("OPTIONS");
  return METHODS.filter((method) => served.has(method));
}

/** A 404, also used by a route that must look absent to a refused caller. */
export function notServed(c: Context): Response {
  return problem(c, { code: "NOT_FOUND", detail: "Not found" });
}

/**
 * Answers an unmatched request as Problem Details, never HTML: 404 for an
 * unknown path, 405 with `Allow` for a wrong method, 204 with `Allow` for
 * `OPTIONS` (RFC 9110).
 */
export function unmatchedHandler(app: Hono<HonoEnv>) {
  return (c: Context): Response => {
    const allowed = allowedMethods(app, c.req.path);
    if (allowed.length === 0) return notServed(c);
    c.header("Allow", allowed.join(", "));
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    return problem(c, {
      code: "METHOD_NOT_ALLOWED",
      detail: `${c.req.method} is not served here: ${allowed.join(", ")} are`,
    });
  };
}
