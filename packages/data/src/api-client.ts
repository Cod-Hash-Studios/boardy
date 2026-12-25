import type {
  API_ROUTES,
  ApiIssue,
  ApiMethod,
  ApiRoute,
  BodyOf,
  ErrorCode,
  PathOf,
  PathParamsOf,
  QueryOf,
  ResponseOf,
  StreamEventOf,
  StreamingRoute,
} from "@app/types";
import {
  entityTag,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  pathOf,
  pointerSteps,
} from "@app/types";
import { SECOND } from "@app/utils/time";
/**
 * Each runtime registers its own client with `setApiClient()` at module load.
 * The `api` proxy resolves it at call time, so import order does not matter.
 */

export interface ApiRequestOptions {
  headers?: Record<string, string>;
  /** Forward TanStack Query's `signal` so navigating away cancels the request. */
  signal?: AbortSignal;
  /** `fetch`'s: the request reaches the API even once its page is closed, its body 64 KB at most. */
  keepalive?: boolean;
  /**
   * The organization the request belongs to, sent instead of the one shown now: a read's key's, a write's at the time it was made.
   * A request sent after the page moved on is then answered in its own organization, or refused, never in another one.
   */
  organization?: string | null;
  /**
   * The answer already held of a sealed read, set by `callUnless()` alone: its seal leaves as
   * `If-None-Match`, and the API's 304 answers it back, the same object.
   */
  unless?: { seal: string; answer: unknown };
}

/** Options of an organization's operation, read or write: `organization` is required so no caller can fall back to the one shown at send time. */
export interface MadeIn extends ApiRequestOptions {
  organization: string | null;
}

type InOrganization<K extends ApiRoute> = (typeof API_ROUTES)[K]["tenancy"] extends "organization"
  ? true
  : false;

/** The reads whose answer carries its seal (`WriteContract.sealed`): the ones `callUnless()` reads. */
export type SealedRoute = {
  [K in ApiRoute]: (typeof API_ROUTES)[K] extends { contract: { sealed: true } } ? K : never;
}[ApiRoute];

/** Adds `If-Match` and `Idempotency-Key` to a write's options. No other file of this package names either header. */
export function writeOptions<
  W extends { revision?: number; idempotencyKey?: string; organization?: string | null },
>(
  write: W,
  options: ApiRequestOptions = {},
): W extends { organization: string | null } ? MadeIn : ApiRequestOptions {
  const headers = { ...options.headers };
  if (write.revision !== undefined) headers[IF_MATCH_HEADER] = entityTag(write.revision);
  if (write.idempotencyKey !== undefined) headers[IDEMPOTENCY_KEY_HEADER] = write.idempotencyKey;
  const made = write.organization !== undefined ? { organization: write.organization } : {};
  return { ...options, ...made, headers } as W extends { organization: string | null }
    ? MadeIn
    : ApiRequestOptions;
}

/** An API error code, or the client's own when no answer came. */
export type ApiErrorCode = ErrorCode | "NETWORK_ERROR" | "TIMEOUT";

/** Codes of a request the API never handled, from the client or the gateway. A screen shows them all as "could not be reached". */
export const UNANSWERED_CODES: ReadonlySet<string> = new Set<ApiErrorCode>([
  "NETWORK_ERROR",
  "TIMEOUT",
  "BAD_GATEWAY",
  "SERVICE_UNAVAILABLE",
  "GATEWAY_TIMEOUT",
]);

export interface ApiClientError {
  /** For a log only, never shown to a person. */
  message: string;
  code?: ApiErrorCode;
  status?: number;
  issues?: ApiIssue[];
  /** The `x-request-id` the API logged the request under. */
  requestId?: string;
  retryAfterSeconds?: number;
  etag?: string;
}

/** Reads an error's request id, `ETag` and `Retry-After`, which may be seconds or an HTTP date. */
export function errorHeadersOf(
  headers: Headers,
  now: number = Date.now(),
): Pick<ApiClientError, "requestId" | "retryAfterSeconds" | "etag"> {
  const requestId = headers.get("x-request-id");
  const etag = headers.get("etag");
  const retryAfterSeconds = retryAfterOf(headers.get("retry-after"), now);
  return {
    ...(requestId ? { requestId } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(etag ? { etag } : {}),
  };
}

function retryAfterOf(value: string | null, now: number): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / SECOND));
}

export type FetchResult<T> = { data: T; error: null } | { data: null; error: ApiClientError };

/** Keeps `code` and `status` so callers branch on them instead of parsing messages. */
export class ApiRequestError extends Error {
  readonly code?: ApiErrorCode;
  readonly status?: number;
  readonly issues?: ApiIssue[];
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;
  readonly etag?: string;

  constructor(error: ApiClientError) {
    super(error.message);
    this.name = "ApiRequestError";
    this.code = error.code;
    this.status = error.status;
    this.issues = error.issues;
    this.requestId = error.requestId;
    this.retryAfterSeconds = error.retryAfterSeconds;
    this.etag = error.etag;
  }
}

const KEPT_4XX = new Set([401, 408, 429]);

/**
 * A refusal no retry mends: a 4xx but a timeout, a throttle and a 401, which proves no session gone
 * (`transport.ts`). What was sent is kept after any other failure.
 */
export function isFinal(error: unknown): boolean {
  const status = error instanceof ApiRequestError ? error.status : undefined;
  return status !== undefined && status >= 400 && status < 500 && !KEPT_4XX.has(status);
}

/**
 * The body fields a 400 names, as dotted paths (`copy.fr.title`), so web and native forms name a field one way.
 * The API's messages are English, so only the place is used. When no path matches a field, the caller shows the refusal at the form's top.
 */
export function refusedPaths(error: unknown): string[] {
  if (!(error instanceof ApiRequestError) || !error.issues?.length) return [];
  const paths = error.issues
    .filter((issue) => issue.in === "body")
    .map((issue) => pointerSteps(issue.pointer).join("."))
    .filter((path) => path !== "");
  return [...new Set(paths)];
}

export interface ApiClient {
  get: <T>(
    path: string,
    params?: Record<string, unknown>,
    options?: ApiRequestOptions,
  ) => Promise<FetchResult<T>>;
  post: <T>(path: string, body?: unknown, options?: ApiRequestOptions) => Promise<FetchResult<T>>;
  put: <T>(path: string, body?: unknown, options?: ApiRequestOptions) => Promise<FetchResult<T>>;
  patch: <T>(path: string, body?: unknown, options?: ApiRequestOptions) => Promise<FetchResult<T>>;
  delete: <T>(path: string, options?: ApiRequestOptions) => Promise<FetchResult<T>>;
  /** A POST answered by server-sent events. The deadline covers the headers only; the caller's signal stops the stream. */
  stream: (
    path: string,
    body: unknown,
    options?: ApiRequestOptions,
  ) => Promise<FetchResult<ReadableStream<Uint8Array>>>;
  /** The organization the app shows now. */
  organization?: () => string | null;
}

let _client: ApiClient | null = null;

export function setApiClient(client: ApiClient): void {
  _client = client;
}

function assertClient(): ApiClient {
  if (!_client) {
    throw new Error(
      "[@app/data] api client not initialized — call setApiClient() at app boot before using services",
    );
  }
  return _client;
}

export const api: ApiClient = {
  get: (path, params, options) => assertClient().get(path, params, options),
  post: (path, body, options) => assertClient().post(path, body, options),
  put: (path, body, options) => assertClient().put(path, body, options),
  patch: (path, body, options) => assertClient().patch(path, body, options),
  delete: (path, options) => assertClient().delete(path, options),
  stream: (path, body, options) => assertClient().stream(path, body, options),
};

/** A write captures this when it is made, so it is sent to that organization whenever it is sent. */
export function shownOrganization(): string | null {
  return _client?.organization?.() ?? null;
}

type ParamsInput<K extends ApiRoute> = [PathParamsOf<PathOf<K>>] extends [never]
  ? { params?: never }
  : { params: Record<PathParamsOf<PathOf<K>>, string> };

/** Required when the schema requires a field, absent when the operation reads none. */
type Part<Name extends string, T> = [T] extends [never]
  ? { [P in Name]?: never }
  : Record<never, never> extends T
    ? { [P in Name]?: T }
    : { [P in Name]: T };

/** Typed by the entry's input schemas, so a client cannot send what the API refuses by shape. */
export type CallInput<K extends ApiRoute> = ParamsInput<K> &
  Part<"query", QueryOf<K>> &
  Part<"body", BodyOf<K>>;

/** What `call()` reads of any input, whatever its operation. */
interface SentInput {
  params?: Record<string, string>;
  query?: Record<string, unknown>;
  body?: unknown;
}

/** A list is repeated and an absent value is left out. */
export function queryString(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const v of value) if (v !== undefined && v !== null) search.append(key, String(v));
      continue;
    }
    search.append(key, String(value));
  }
  return search.toString();
}

/**
 * Calls an API operation by its `API_ROUTES` key, so its params and answer are typed by that entry.
 * Throws `ApiRequestError` on an error and answers `null` for a 204.
 */
export async function call<K extends ApiRoute>(
  key: K,
  input: CallInput<K>,
  ...[options = {}]: InOrganization<K> extends true
    ? [options: MadeIn]
    : [options?: ApiRequestOptions]
): Promise<ResponseOf<K>> {
  const sent: SentInput = input;
  const space = key.indexOf(" ");
  const method = key.slice(0, space) as ApiMethod;
  const bare = pathOf(key.slice(space + 1), sent.params ?? {});
  // A write's query rides in its path: the client's writes take a body alone.
  const query = method !== "GET" && sent.query ? queryString(sent.query) : "";
  const path = query ? `${bare}?${query}` : bare;
  const client = assertClient();
  const result =
    method === "GET"
      ? await client.get<ResponseOf<K>>(path, sent.query, options)
      : method === "DELETE"
        ? await client.delete<ResponseOf<K>>(path, options)
        : await client[method === "POST" ? "post" : method === "PUT" ? "put" : "patch"]<
            ResponseOf<K>
          >(path, sent.body, options);
  if (result.error) throw new ApiRequestError(result.error);
  return result.data;
}

/**
 * Reads a sealed operation unless it still answers what the caller holds. The seal of `held` leaves
 * as `If-None-Match`; while the answer still reads so the API sends no body (304) and this answers
 * `held` itself, the same object, so nothing that reads it sees a change. With nothing held, it is
 * `call()`.
 */
export async function callUnless<K extends SealedRoute>(
  key: K,
  input: CallInput<K>,
  held: (ResponseOf<K> & { data: { seal: string } }) | undefined,
  ...[options = {}]: InOrganization<K> extends true
    ? [options: MadeIn]
    : [options?: ApiRequestOptions]
): Promise<ResponseOf<K>> {
  const sent: SentInput = input;
  const path = pathOf(key.slice(key.indexOf(" ") + 1), sent.params ?? {});
  const result = await assertClient().get<ResponseOf<K>>(
    path,
    sent.query,
    held ? { ...options, unless: { seal: held.data.seal, answer: held } } : options,
  );
  if (result.error) throw new ApiRequestError(result.error);
  return result.data;
}

/**
 * Yields each server-sent event parsed by `schema`, its route's, which the caller names: read from the
 * table, it would bring every module's. An aborted signal ends the stream without an error.
 */
export async function* callStream<K extends StreamingRoute>(
  key: K,
  schema: { parse: (data: unknown) => StreamEventOf<K> },
  input: CallInput<K>,
  ...[options = {}]: InOrganization<K> extends true
    ? [options: MadeIn]
    : [options?: ApiRequestOptions]
): AsyncGenerator<StreamEventOf<K>> {
  // Widened to string so this still types when no route streams.
  const route: string = key;
  const sent: SentInput = input;
  const space = route.indexOf(" ");
  const path = pathOf(route.slice(space + 1), sent.params ?? {});
  const result = await assertClient().stream(path, sent.body, options);
  if (result.error) throw new ApiRequestError(result.error);
  for await (const event of serverSentEvents(result.data, schema, options.signal))
    yield event as StreamEventOf<K>;
}

/** Parses server-sent events across any chunking. An event ends on a blank line and its data is its `data:` lines joined. */
export async function* serverSentEvents(
  body: ReadableStream<Uint8Array>,
  schema: { parse: (data: unknown) => unknown },
  signal?: AbortSignal,
): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  try {
    for (;;) {
      const { done, value } = await reader.read().catch((error: unknown) => {
        // Stopped by the caller, not a failure.
        if (signal?.aborted) return { done: true as const, value: undefined };
        throw error;
      });
      if (done) return;
      buffered += decoder.decode(value, { stream: true });
      for (let end = buffered.indexOf("\n\n"); end >= 0; end = buffered.indexOf("\n\n")) {
        const event = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        const data = event
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice("data:".length).trimStart())
          .join("\n");
        if (data) yield schema.parse(JSON.parse(data));
      }
    }
  } finally {
    reader.releaseLock();
  }
}
