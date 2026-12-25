import {
  type ApiClient,
  type ApiClientError,
  type ApiRequestOptions,
  type FetchResult,
  setApiClient,
} from "@app/data/api-client";
import {
  API_ROUTES,
  type ApiMethod,
  type ApiResponse,
  type ApiRoute,
  type ResponseOf,
  type StreamEventOf,
  type StreamingRoute,
  successSchemaOf,
} from "@app/types";
import { z } from "zod";

export interface ApiCall {
  route: ApiRoute;
  method: ApiMethod;
  path: string;
  body?: unknown;
  params?: Record<string, unknown>;
  /** Such as `Idempotency-Key` or `If-Match`. */
  headers?: Record<string, string>;
  /** TanStack Query's, which cancels the request once no screen reads it. */
  signal?: AbortSignal;
  /** Whether it outlives its page. */
  keepalive?: boolean;
  /** The organization its caller names, over the one the client shows. */
  organization?: string | null;
}

/**
 * The calls no one cancelled. Under `<StrictMode>`, a read's first request is cancelled by the
 * replayed unmount and sent again, so a test counts what the screen kept.
 */
export const kept = (calls: readonly ApiCall[]): ApiCall[] =>
  calls.filter((call) => !call.signal?.aborted);

export type Answer<R extends ApiRoute> =
  | (R extends StreamingRoute ? { stream: ReadableStream<Uint8Array> } : { data: ResponseOf<R> })
  | { error: ApiClientError };

/** Server-sent events as the API writes them. `open` keeps the stream open for a test that stops it. */
export function eventStream<R extends StreamingRoute>(
  _route: R,
  events: readonly StreamEventOf<R>[],
  { open = false }: { open?: boolean } = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const event of events)
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      if (!open) controller.close();
    },
  });
}

/** Typed by `API_ROUTES`, so a test cannot hand a screen a shape the API never produces. */
export type ApiAnswers = {
  [R in ApiRoute]?: (call: ApiCall) => Answer<R> | Promise<Answer<R>>;
};

const ROUTES = (Object.keys(API_ROUTES) as ApiRoute[]).map((route) => {
  const space = route.indexOf(" ");
  const path = route.slice(space + 1).replace(/\{[A-Za-z]+\}/g, "[^/?]+");
  return { route, method: route.slice(0, space), pattern: new RegExp(`^${path}$`) };
});

function routeOf(method: ApiMethod, path: string): ApiRoute {
  const found = ROUTES.find(
    (r) => r.method === method && r.pattern.test(path.split("?")[0] ?? path),
  );
  if (!found)
    throw new Error(
      `${method} ${path} is no operation of API_ROUTES (packages/types/src/routes.ts): add it there, with what it answers`,
    );
  return found.route;
}

export function success<T>(data: T): ApiResponse<T> {
  return { data };
}

const sentWith = (options: ApiRequestOptions = {}) => ({
  headers: options.headers,
  signal: options.signal,
  keepalive: options.keepalive,
  organization: options.organization,
});

/**
 * Stands in for the API client and returns the calls it receives.
 * A success is parsed by its route's schema, so a cast or a drifted builder fails the call.
 * An unanswered operation is refused.
 */
export function installApi(answers: ApiAnswers): ApiCall[] {
  const calls: ApiCall[] = [];
  const respond = async <T>(
    method: ApiMethod,
    path: string,
    rest: Omit<ApiCall, "route" | "method" | "path">,
  ): Promise<FetchResult<T>> => {
    const route = routeOf(method, path);
    const call: ApiCall = { route, method, path, ...rest };
    calls.push(call);
    const answer = answers[route] as ((call: ApiCall) => Answer<ApiRoute>) | undefined;
    if (!answer) refuse(method, path);
    const result = await answer(call);
    if ("error" in result) return { data: null, error: result.error };
    if ("stream" in result) return { data: result.stream as T, error: null };
    heldToSchema(route, result.data);
    return { data: result.data as T, error: null };
  };
  setApiClient({
    get: (path, params, options) => respond("GET", path, { params, ...sentWith(options) }),
    post: (path, body, options) => respond("POST", path, { body, ...sentWith(options) }),
    put: (path, body, options) => respond("PUT", path, { body, ...sentWith(options) }),
    patch: (path, body, options) => respond("PATCH", path, { body, ...sentWith(options) }),
    delete: (path, options) => respond("DELETE", path, sentWith(options)),
    stream: async (path, body, options) => {
      const answered = await respond<ReadableStream<Uint8Array>>("POST", path, {
        body,
        ...sentWith(options),
      });
      return answered.data
        ? { data: abortable(answered.data, options?.signal), error: null }
        : answered;
    },
  });
  return calls;
}

/** Aborts like a fetched body: after the signal fires, a pending or later read rejects. */
function abortable(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal | undefined,
): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  return new ReadableStream({
    start(controller) {
      signal?.addEventListener(
        "abort",
        () => controller.error(new DOMException("The request was aborted", "AbortError")),
        { once: true },
      );
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (signal?.aborted) return;
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

function heldToSchema(route: ApiRoute, body: unknown): void {
  const entry = API_ROUTES[route];
  const schema = successSchemaOf(entry);
  if (!schema || "stream" in entry) return;
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new Error(
      `A test answered ${route} with a body its schema refuses:\n${z.prettifyError(parsed.error)}`,
    );
}

function refuse(method: ApiMethod, path: string): never {
  throw new Error(`Unanswered API call in a test: ${method} ${path}. Answer it with installApi().`);
}

/**
 * The registered client outlives a test file.
 * Without this, a test that forgets `installApi()` reaches the previous file's stand-in or the real client.
 */
const refusing: ApiClient = {
  get: (path) => refuse("GET", path),
  post: (path) => refuse("POST", path),
  put: (path) => refuse("PUT", path),
  patch: (path) => refuse("PATCH", path),
  delete: (path) => refuse("DELETE", path),
  stream: (path) => refuse("POST", path),
};

export function resetApi(): void {
  setApiClient(refusing);
}
