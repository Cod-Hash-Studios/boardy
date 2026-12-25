import {
  type AnsweredCode,
  type ApiIssue,
  type CodeOfStatus,
  type ErrorStatus,
  type IssueLocation,
  jsonPointer,
  STATUS_OF,
} from "@app/types";

/** The one builder of an `ApiIssue`, its path written as a JSON pointer. */
export function issueAt(
  location: IssueLocation,
  path: readonly PropertyKey[],
  message: string,
): ApiIssue {
  return { in: location, pointer: jsonPointer(path), message };
}

export interface AppErrorOptions {
  /** The fields at fault, on a `VALIDATION_ERROR`. */
  issues?: ApiIssue[];
  /** Such as `Retry-After` on a 429 or `ETag` on a 412. */
  headers?: Record<string, string>;
}

/**
 * The only way to fail a request. The status comes from the code, never the
 * throw site. Below 500 the message reaches the client. At 500 and above it
 * is only logged.
 */
export class AppError extends Error {
  readonly statusCode: ErrorStatus;
  readonly code: AnsweredCode;
  readonly options: AppErrorOptions;

  constructor(message: string, code: AnsweredCode, options: AppErrorOptions = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.options = options;
    this.statusCode = STATUS_OF[code];
  }
}

// The common refusals, built here once so no module picks its own message
// and headers. A 401, 403, 404 or 429 is built nowhere else.

/** Also answers another organization's row, which is never confirmed to exist. */
export function notFound(message = "Not found", code: CodeOfStatus<404> = "NOT_FOUND"): AppError {
  return new AppError(message, code);
}

/** `message` says why. */
export function forbidden(message: string, code: CodeOfStatus<403> = "FORBIDDEN"): AppError {
  return new AppError(message, code);
}

/** The `WWW-Authenticate` challenge RFC 9110 requires on every 401, Better Auth's included. */
export const SESSION_CHALLENGE = 'Session realm="api"';

/** No valid session, or one that may no longer act. */
export function unauthorized(message = "Unauthorized"): AppError {
  return new AppError(message, "UNAUTHORIZED");
}

/** The challenge of a 401 the agent door answers: an agent link's token, never a session. */
export const BEARER_CHALLENGE = 'Bearer realm="api"';

/** A bearer refused by the agent door. */
export function bearerUnauthorized(
  message: string,
  code: "UNAUTHORIZED" | "AGENT_LINK_REVOKED" = "UNAUTHORIZED",
): AppError {
  return new AppError(message, code, { headers: { "WWW-Authenticate": BEARER_CHALLENGE } });
}

export interface Throttled {
  /** Lowercase letters, digits and dashes, as `RateLimit-Policy` lists it. */
  policy: string;
  /** Requests allowed per window. */
  limit: number;
  windowSeconds: number;
  /** Seconds until the window resets, at least one. */
  retryAfterSeconds: number;
}

/**
 * `Retry-After`, plus `RateLimit-Policy` and `RateLimit` from
 * draft-ietf-httpapi-ratelimit-headers-11. A client reads `Retry-After` first.
 */
export function throttledHeaders(throttled: Throttled): Record<string, string> {
  const name = `"${throttled.policy.replace(/[^a-z0-9-]/g, "-")}"`;
  return {
    "Retry-After": String(throttled.retryAfterSeconds),
    "RateLimit-Policy": `${name};q=${throttled.limit};w=${throttled.windowSeconds}`,
    RateLimit: `${name};r=0;t=${throttled.retryAfterSeconds}`,
  };
}

export function rateLimited(message: string, throttled: Throttled): AppError {
  return new AppError(message, "RATE_LIMITED", { headers: throttledHeaders(throttled) });
}

/** A cursor this list did not write, or wrote for other filters. */
export function invalidCursor(message: string): AppError {
  return new AppError(message, "INVALID_CURSOR", {
    issues: [issueAt("query", ["cursor"], message)],
  });
}
