import {
  A_IM_HEADER,
  type ApiError,
  EVENT_STREAM,
  IF_NONE_MATCH_HEADER,
  IM_HEADER,
  ORGANIZATION_HEADER,
  PATHS_OUTSIDE_ORGANIZATIONS,
  ROWS_DELTA,
  type RowsDelta,
  rowsPatch,
  sealTag,
} from "@app/types";
import { fetchWithin, UnansweredError } from "@app/utils/outbound";
import {
  type ApiClient,
  type ApiClientError,
  type ApiErrorCode,
  type ApiRequestOptions,
  errorHeadersOf,
  type FetchResult,
  queryString,
} from "./api-client";

/** What differs between API clients. How a request is sent and its answer read is written once, in `createApiClient()`. */
export interface Transport {
  url: (path: string) => string;
  /** Covers the body too, not only the headers. */
  timeoutMs: number;
  init?: Pick<RequestInit, "credentials" | "cache">;
  /**
   * The session cookie a native client stores itself, sent with `credentials: "omit"` so the platform adds none.
   * A browser leaves it unset.
   */
  cookie?: () => string;
  /** The call's own headers override these. */
  headers?: (path: string) => Record<string, string>;
  refuse?: (headers: Record<string, string>) => ApiClientError | null;
  /**
   * A 401 from any request, read through a cache or not. It does not prove the session gone,
   * so the app asks Better Auth before it ends it.
   */
  onSessionGone?: () => void;
  onError?: (error: ApiClientError) => void;
  /** A phone reads each answer's `Date` for the server's clock and to know the network is up. */
  onAnswer?: (res: Response) => void;
}

/** An app's own client: the organization its screens show, and who hears that it is the person's no more. */
export interface AppApiClient extends ApiClient {
  /** Named on every organization request unless a write names its own (`ApiRequestOptions.organization`). */
  showOrganization: (organizationId: string | null) => void;
  /**
   * Runs on a 403 `NO_ACTIVE_ORGANIZATION` from any request, read through a cache or not, with the
   * organization the request named.
   */
  onOrganizationGone: (handler: ((organizationId: string) => void) | null) => void;
}

type Refusal = Pick<ApiClientError, "status" | "code">;

/** The app checks the session, then ends it. */
export function isSessionGone(error: Refusal): boolean {
  return error.status === 401;
}

/** The person left the organization the request names, was removed from it, or it was deleted. */
export function isOrganizationGone(error: Refusal): boolean {
  return error.status === 403 && error.code === "NO_ACTIVE_ORGANIZATION";
}

/** Shared by the web client, Better Auth's client and the web proxy's upstream call. */
export const BROWSER_TIMEOUT_MS = 30_000;

const OUTSIDE = PATHS_OUTSIDE_ORGANIZATIONS.map((path) => {
  const pattern = path.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[^}]+\}/g, "[^/]+");
  return new RegExp(`^${pattern}$`);
});

/** An undeclared path counts as inside, so it names the organization and the API refuses rather than guesses. */
const outsideOrganizations = (path: string) => {
  const [pathname = path] = path.split("?");
  return OUTSIDE.some((pattern) => pattern.test(pathname));
};

/**
 * Names the shown organization on an organization operation: the API acts in it, whichever the session holds.
 * Personal, admin and public operations carry none, including the profile read a client learns its organization from.
 */
export function organizationHeaders(
  path: string,
  organizationId: string | null,
): Record<string, string> {
  return organizationId && !outsideOrganizations(path)
    ? { [ORGANIZATION_HEADER]: organizationId }
    : {};
}

/**
 * Refused before it leaves, as the API refuses an organization the person is not in: named by no
 * header, an organization operation would be answered in the session's, which no screen shows.
 */
const NONE_SHOWN = {
  message: "No organization is shown",
  status: 403,
  code: "NO_ACTIVE_ORGANIZATION",
} satisfies ApiClientError;

export const NETWORK_ERROR = "NETWORK_ERROR" satisfies ApiErrorCode;
/** Also used for a request its caller abandoned. */
export const TIMEOUT = "TIMEOUT" satisfies ApiErrorCode;

/** Rethrows anything but `UnansweredError`: that is a code fault, and an error value would hide it. */
export function unansweredError(error: unknown): ApiClientError {
  if (!(error instanceof UnansweredError)) throw error;
  if (error.reason === "network") return { message: "Network error", code: NETWORK_ERROR };
  return { message: "Request timed out", code: TIMEOUT };
}

/**
 * Better Auth's `fetch` on every client, bounded like our requests. `@better-fetch` (1.3) does not
 * catch a rejected `fetch`, so a call would throw past its `{ error }` and leave its caller half
 * done. A request with no answer gets a gateway's 503 or 504 instead, so every call returns
 * `{ error }`. Its own `timeout` option stops at the headers, and only when the call passes no signal.
 */
export async function authFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetchWithin(BROWSER_TIMEOUT_MS, input, init);
  } catch (error) {
    const { message, code } = unansweredError(error);
    // Not the static `Response.json()`, which Safari before 17 lacks.
    return new Response(JSON.stringify({ message, code }), {
      status: code === TIMEOUT ? 504 : 503,
      headers: { "content-type": "application/json" },
    });
  }
}

function parseJson(text: string): Partial<ApiError> {
  try {
    return JSON.parse(text) as Partial<ApiError>;
  } catch {
    return {};
  }
}

function errorOf(res: Response, text: string): ApiClientError {
  const json = parseJson(text);
  return {
    message: json.detail || "Request failed",
    code: json.code,
    status: res.status,
    issues: json.issues,
    ...errorHeadersOf(res.headers),
  };
}

/**
 * The seal of a sealed read's answer, as the API reads it (`sealed()`, the API's `common/seal.ts`):
 * a digest of everything it says but its seal, in the order it says it.
 */
async function sealOf(data: Record<string, unknown>): Promise<string> {
  const { seal: _seal, ...said } = data;
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(said))),
  );
  let binary = "";
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "").slice(0, 22);
}

/**
 * A sealed read's answer rebuilt from the one held and a 226's delta, or null where it cannot be
 * trusted: no `IM: rows`, a delta that does not fit what is held, or an answer that does not read
 * as the seal it carries. A rebuilt answer is the API's own, member for member, or it is not kept.
 */
async function rebuiltAnswer(held: unknown, res: Response, text: string): Promise<unknown> {
  if (res.headers.get(IM_HEADER) !== ROWS_DELTA) return null;
  try {
    const rebuilt = rowsPatch(held, JSON.parse(text) as RowsDelta);
    if (typeof rebuilt !== "object" || rebuilt === null || !("data" in rebuilt)) return null;
    const { data } = rebuilt as { data: unknown };
    if (typeof data !== "object" || data === null) return null;
    const said = data as Record<string, unknown>;
    return typeof said.seal === "string" && (await sealOf(said)) === said.seal ? rebuilt : null;
  } catch {
    return null;
  }
}

export function createApiClient(transport: Transport): AppApiClient {
  let shownId: string | null = null;
  let onGone: ((organizationId: string) => void) | null = null;
  const shown = () => shownId;
  const failed = (error: ApiClientError, headers: Record<string, string>) => {
    if (isSessionGone(error)) transport.onSessionGone?.();
    const named = headers[ORGANIZATION_HEADER];
    if (named && isOrganizationGone(error)) onGone?.(named);
    transport.onError?.(error);
  };
  const refusedOf = (path: string, headers: Record<string, string>): ApiClientError | null =>
    transport.refuse?.(headers) ??
    (headers[ORGANIZATION_HEADER] || outsideOrganizations(path) ? null : NONE_SHOWN);
  const headersOf = (path: string, options: ApiRequestOptions): Record<string, string> => ({
    ...transport.headers?.(path),
    ...organizationHeaders(
      path,
      options.organization !== undefined ? options.organization : shown(),
    ),
    ...options.headers,
  });

  async function request<T>(
    path: string,
    init: { method: string; body?: unknown } & ApiRequestOptions,
  ): Promise<FetchResult<T>> {
    const headers = headersOf(path, init);
    if (init.unless) {
      headers[IF_NONE_MATCH_HEADER] = sealTag(init.unless.seal);
      headers[A_IM_HEADER] = ROWS_DELTA;
    }
    const cookie = transport.cookie?.();
    if (cookie) headers.Cookie = cookie;
    const refused = refusedOf(path, headers);
    if (refused) return { data: null, error: refused };

    const hasBody = init.body !== undefined;
    // A body-less POST is sent as JSON too, or the API's CSRF guard reads it as a form and refuses a native client.
    if (hasBody || init.method === "POST") headers["Content-Type"] = "application/json";

    let answer: { res: Response; text: string };
    try {
      // The body is read within the deadline, so a response stalled after its headers counts as unanswered.
      answer = await fetchWithin(
        transport.timeoutMs,
        transport.url(path),
        {
          ...transport.init,
          ...(transport.cookie ? { credentials: "omit" } : {}),
          method: init.method,
          headers,
          body: hasBody ? JSON.stringify(init.body) : undefined,
          signal: init.signal,
          ...(init.keepalive ? { keepalive: true } : {}),
        },
        async (res) => ({ res, text: await res.text() }),
      );
    } catch (error) {
      return { data: null, error: unansweredError(error) };
    }
    const { res } = answer;
    transport.onAnswer?.(res);
    // A sealed read that still says what the caller holds: no body came, the answer is the one held.
    if (res.status === 304 && init.unless) return { data: init.unless.answer as T, error: null };
    // What changed alone: laid over the answer held, and kept only if it then reads as its seal
    // says. Anything else is read whole, with no word of what is held.
    if (res.status === 226 && init.unless) {
      const rebuilt = await rebuiltAnswer(init.unless.answer, res, answer.text);
      if (rebuilt !== null) return { data: rebuilt as T, error: null };
      const { unless: _held, ...whole } = init;
      return request<T>(path, whole);
    }
    if (!res.ok) {
      const error = errorOf(res, answer.text);
      failed(error, headers);
      return { data: null, error };
    }
    return { data: (res.status === 204 ? null : parseJson(answer.text)) as T, error: null };
  }

  async function stream(
    path: string,
    body: unknown,
    options: ApiRequestOptions = {},
  ): Promise<FetchResult<ReadableStream<Uint8Array>>> {
    const headers: Record<string, string> = {
      ...headersOf(path, options),
      "Content-Type": "application/json",
      Accept: EVENT_STREAM,
    };
    const cookie = transport.cookie?.();
    if (cookie) headers.Cookie = cookie;
    const refused = refusedOf(path, headers);
    if (refused) return { data: null, error: refused };
    // Never test `instanceof Response`: on a phone the answer comes from `expo/fetch`, not the global `Response`.
    let answer: Response | { res: Response; text: string };
    try {
      // A refusal's body is read within the deadline, so a stalled refusal is bounded too.
      answer = await fetchWithin(
        transport.timeoutMs,
        transport.url(path),
        {
          ...transport.init,
          ...(transport.cookie ? { credentials: "omit" } : {}),
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: options.signal,
        },
        async (res): Promise<Response | { res: Response; text: string }> =>
          res.ok && res.body ? res : { res, text: await res.text() },
      );
    } catch (error) {
      return { data: null, error: unansweredError(error) };
    }
    if (!("res" in answer)) return { data: answer.body as ReadableStream<Uint8Array>, error: null };
    const error = errorOf(answer.res, answer.text);
    failed(error, headers);
    return { data: null, error };
  }

  return {
    organization: shown,
    showOrganization: (organizationId) => {
      shownId = organizationId;
    },
    onOrganizationGone: (handler) => {
      onGone = handler;
    },
    stream,
    get: <T>(path: string, params?: Record<string, unknown>, options?: ApiRequestOptions) => {
      const query = params ? queryString(params) : "";
      return request<T>(query ? `${path}?${query}` : path, { method: "GET", ...options });
    },
    post: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
      request<T>(path, { method: "POST", body, ...options }),
    put: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
      request<T>(path, { method: "PUT", body, ...options }),
    patch: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
      request<T>(path, { method: "PATCH", body, ...options }),
    delete: <T>(path: string, options?: ApiRequestOptions) =>
      request<T>(path, { method: "DELETE", ...options }),
  };
}
