import type { ApiError, ApiIssue } from "./api-error";
import { keysOf } from "./keys";
import { ACCESS_ERRORS } from "./modules/access/errors";
import { AGENTS_ERRORS } from "./modules/agents/errors";
import { AI_ERRORS } from "./modules/ai/errors";
import { ARCHIVES_ERRORS } from "./modules/archives/errors";
import { AUTH_ERRORS } from "./modules/auth/errors";
import { BOARDS_ERRORS } from "./modules/boards/errors";
import { BROADCASTS_ERRORS } from "./modules/broadcasts/errors";
import { COMMENTS_ERRORS } from "./modules/comments/errors";
import { HOSTED_ERRORS } from "./modules/hosted/errors";
import { NOTIFICATIONS_ERRORS } from "./modules/notifications/errors";
import { PROJECTS_ERRORS } from "./modules/projects/errors";
import { SCREENS_ERRORS } from "./modules/screens/errors";
import { START_ERRORS } from "./modules/start/errors";
import { STORAGE_ERRORS } from "./modules/storage/errors";
import { USERS_ERRORS } from "./modules/users/errors";
import { VERSIONS_ERRORS } from "./modules/versions/errors";
import { ownersOf, registry } from "./registry";

export type ErrorStatus =
  | 400
  | 401
  | 403
  | 404
  | 405
  | 409
  | 412
  | 413
  | 415
  | 422
  | 426
  | 428
  | 429
  | 500
  | 502
  | 503
  | 504;

/** The codes no module owns, which the request pipeline answers on any route. */
const PLATFORM_STATUS = {
  // Transport / framework
  VALIDATION_ERROR: 400,
  INVALID_CURSOR: 400,
  NOT_FOUND: 404,
  /** The path exists, not with this method: `Allow` lists the methods it serves. */
  METHOD_NOT_ALLOWED: 405,
  HTTP_ERROR: null,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  BAD_GATEWAY: 502,
  GATEWAY_TIMEOUT: 504,
  /** A native build under its platform's minimum version (`APP_VERSION_HEADER`). */
  CLIENT_TOO_OLD: 426,
  // Session and organization, checked before any handler
  UNAUTHORIZED: 401,
  ACCOUNT_BANNED: 403,
  FORBIDDEN: 403,
  /** The request acts in no organization: its session holds none, or the one named is none of the caller's. */
  NO_ACTIVE_ORGANIZATION: 403,
  // Integrity
  CONFLICT: 409,
  // Write semantics
  /** The key was already sent with a different request. */
  IDEMPOTENCY_KEY_REUSED: 422,
  /** The first request with this key has not answered yet. */
  IDEMPOTENCY_KEY_IN_FLIGHT: 409,
  /** The resource changed since the revision `If-Match` names. */
  REVISION_CHANGED: 412,
  /** A change sent without a usable `If-Match`. */
  REVISION_REQUIRED: 428,
} as const satisfies Record<string, ErrorStatus | null>;

/**
 * One line per module, its codes in `modules/<m>/errors.ts`. The part's name
 * is also the web's message namespace: `<m>.errors.<CODE>`, or `common.errors` for the platform.
 */
const ERROR_PARTS = {
  platform: PLATFORM_STATUS,
  auth: AUTH_ERRORS,
  users: USERS_ERRORS,
  notifications: NOTIFICATIONS_ERRORS,
  broadcasts: BROADCASTS_ERRORS,
  ai: AI_ERRORS,
  storage: STORAGE_ERRORS,
  access: ACCESS_ERRORS,
  archives: ARCHIVES_ERRORS,
  projects: PROJECTS_ERRORS,
  boards: BOARDS_ERRORS,
  screens: SCREENS_ERRORS,
  agents: AGENTS_ERRORS,
  comments: COMMENTS_ERRORS,
  versions: VERSIONS_ERRORS,
  start: START_ERRORS,
  hosted: HOSTED_ERRORS,
} as const;

/**
 * Every code the API can answer, with its one status. Every answer takes its
 * status from here, so no throw site picks one. `null` marks `HTTP_ERROR`,
 * which keeps the framework's own status.
 */
export const STATUS_OF = registry("STATUS_OF", ERROR_PARTS) satisfies Record<
  string,
  ErrorStatus | null
>;

/** The part that declares each code: `platform` or a module name. */
export const ERROR_OWNER = ownersOf(ERROR_PARTS);

export const ERROR_CODES = keysOf(STATUS_OF);
export type ErrorCode = keyof typeof STATUS_OF;

/** A code `AppError` can throw, so every code except `HTTP_ERROR`. */
export type AnsweredCode = {
  [K in ErrorCode]: (typeof STATUS_OF)[K] extends null ? never : K;
}[ErrorCode];

/** `CodeOfStatus<404>` is every not-found code. */
export type CodeOfStatus<S extends ErrorStatus> = {
  [K in AnsweredCode]: (typeof STATUS_OF)[K] extends S ? K : never;
}[AnsweredCode];

export type FaultCode = CodeOfStatus<500 | 502 | 503 | 504>;

export type RefusalCode = Exclude<AnsweredCode, FaultCode>;

/**
 * The organization a request acts in: the one its page shows, whichever the session holds, so two
 * tabs work on two organizations at once (decision 0039). The API answers 403 `NO_ACTIVE_ORGANIZATION` where
 * the caller is no member at that instant. A request that names none acts in the session's.
 */
export const ORGANIZATION_HEADER = "x-organization-id";

/** Names, in a page's address, the organization its tab shows, where it names no project and no board. */
export const ORGANIZATION_PARAM = "org";

/**
 * The native binary's `MAJOR.MINOR.PATCH`, sent on every request from the
 * first build. With `APP_PLATFORM_HEADER` it lets the API refuse a build under the minimum.
 */
export const APP_VERSION_HEADER = "x-app-version";

/** `ios` or `android`. A request missing it is never refused, since older builds send the version alone. */
export const APP_PLATFORM_HEADER = "x-app-platform";

/**
 * Sent on the web server's render reads, which cannot set a cookie. The API
 * then skips the rolling refresh and leaves it to a browser request.
 */
export const SESSION_REFRESH_HEADER = "x-session-refresh";

/** One UUID per action, so a retry replays the first answer instead of acting twice. */
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

export const IDEMPOTENT_REPLAYED_HEADER = "Idempotent-Replayed";

export const IF_MATCH_HEADER = "If-Match";

/** The strong entity tag of a revision, as `ETag` and `If-Match` carry it. */
export function entityTag(revision: number): string {
  return `"${revision}"`;
}

export const IF_NONE_MATCH_HEADER = "If-None-Match";

/**
 * A sealed read asked for what changed alone (RFC 3229): `A-IM` names the form the client takes,
 * `IM` the one answered, with a 226, and `Delta-Base` the seal of the answer it is laid over
 * (`rows-delta.ts`).
 */
export const A_IM_HEADER = "A-IM";
export const IM_HEADER = "IM";
export const DELTA_BASE_HEADER = "Delta-Base";

/** The strong entity tag of a sealed read's answer (`WriteContract.sealed`), as `ETag` and `If-None-Match` carry it. */
export function sealTag(seal: string): string {
  return `"${seal}"`;
}

/**
 * A success carries its data only. `status` and `message` are refused because
 * the HTTP status already says it and a client never shows the API's sentences.
 */
export interface ApiResponse<T = unknown> {
  data: T;
  status?: never;
  message?: never;
}

export const ISSUE_LOCATIONS = ["body", "query", "path", "header"] as const;
export type IssueLocation = (typeof ISSUE_LOCATIONS)[number];

/** The RFC 6901 JSON pointer of a path. */
export function jsonPointer(path: readonly PropertyKey[]): string {
  return path.map((step) => `/${String(step).replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");
}

export function pointerSteps(pointer: string): string[] {
  if (pointer === "") return [];
  return pointer
    .slice(1)
    .split("/")
    .map((step) => step.replace(/~1/g, "/").replace(/~0/g, "~"));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

const STATUS_PHRASES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  412: "Precondition Failed",
  413: "Content Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Content",
  428: "Precondition Required",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

/**
 * The one builder of an error body, shared by the API and the web's proxy so both answer
 * the same shape. Only `HTTP_ERROR` passes its own `status`.
 */
export function problemDetails(input: {
  code: ErrorCode;
  detail: string;
  requestId?: string;
  status?: number;
  issues?: ApiIssue[];
}): ApiError {
  const status = input.status ?? STATUS_OF[input.code] ?? 500;
  return {
    type: "about:blank",
    title: STATUS_PHRASES[status] ?? (status >= 500 ? "Server Error" : "Client Error"),
    status,
    detail: input.detail,
    ...(input.requestId
      ? {
          ...(UUID.test(input.requestId) ? { instance: `urn:uuid:${input.requestId}` } : {}),
          requestId: input.requestId,
        }
      : {}),
    code: input.code,
    ...(input.issues && input.issues.length > 0 ? { issues: input.issues } : {}),
  };
}

/**
 * A page of a cursor-paged list, `nextCursor` null on the last. There is no total or page
 * number, because rows written between two requests would shift an offset.
 */
export interface CursorPageResponse<T> extends ApiResponse<T[]> {
  page: { nextCursor: string | null; limit: number };
}

/** A cursor page as services and hooks hold it. */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

export const PAGE_LIMIT = { default: 20, max: 100 } as const;
