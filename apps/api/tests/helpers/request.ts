import type { Hono } from "hono";
import { TEST_AUTH_COOKIE } from "./auth-mock";

export type RequestOptions = {
  headers?: Record<string, string>;
  query?: Record<string, string>;
};

type TestResponse<T = unknown> = {
  status: number;
  json: T;
  raw: Response;
};

// biome-ignore lint/suspicious/noExplicitAny: accepts any Hono app regardless of its Env generics.
type AnyHono = Hono<any, any, any>;

function buildUrl(path: string, query?: Record<string, string>): string {
  const url = new URL(path, "http://localhost");
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

/** The credential the auth stand-in requires (`auth-mock.ts`), joined to a test's own cookie. */
export function withAuth(options: RequestOptions = {}): RequestOptions {
  const { cookie, ...headers } = options.headers ?? {};
  return {
    ...options,
    headers: { ...headers, cookie: cookie ? `${TEST_AUTH_COOKIE}; ${cookie}` : TEST_AUTH_COOKIE },
  };
}

let bearerInstead: string | null = null;

/**
 * While set, every request carrying the auth stand-in's credential sends this link's bearer in its
 * place, its cookie dropped: the isolation suite's agent pass (`isolation.ts`) runs a case's own
 * `send()` as an agent of its sender. `null` sends the person again.
 */
export function sendAsBearer(secret: string | null): void {
  bearerInstead = secret;
}

/** The credential of the sender, for a test that builds its own request (`app.request`). */
export function credentialHeaders(): Record<string, string> {
  return bearerInstead
    ? { authorization: `Bearer ${bearerInstead}` }
    : { cookie: TEST_AUTH_COOKIE };
}

function asBearer(headers: Record<string, string>): Record<string, string> {
  if (!bearerInstead) return headers;
  const { cookie, ...rest } = headers;
  const pairs = (cookie ?? "").split(";").map((pair) => pair.trim());
  if (!pairs.includes(TEST_AUTH_COOKIE)) return headers;
  const others = pairs.filter((pair) => pair !== "" && pair !== TEST_AUTH_COOKIE).join("; ");
  return {
    ...rest,
    ...(others ? { cookie: others } : {}),
    authorization: `Bearer ${bearerInstead}`,
  };
}

/** An agent link's bearer alone, no cookie: what the synced folder sends (`insertTestAgentLink()`). */
export function withAgent(secret: string, options: RequestOptions = {}): RequestOptions {
  return { ...options, headers: { authorization: `Bearer ${secret}`, ...options.headers } };
}

/** A person's write that asks an `Idempotency-Key`, a new one each time. */
export const withKey = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });

/** The same, of an agent link's. */
export const keyed = (link: { secret: string }) =>
  withAgent(link.secret, { headers: { "idempotency-key": crypto.randomUUID() } });

/** A person's write over the revision they read. */
export const withRevision = (revision: number) =>
  withAuth({ headers: { "if-match": `"${revision}"` } });

async function request<T = unknown>(
  app: AnyHono,
  method: string,
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<TestResponse<T>> {
  const url = buildUrl(path, options.query);
  // Browsers send `Sec-Fetch-Site` on every request; Hono's csrf guard treats
  // a body-less mutation without it (and without Content-Type) as a form post.
  const headers: Record<string, string> = asBearer({
    "sec-fetch-site": "same-origin",
    ...options.headers,
  });
  const init: RequestInit = { method, headers };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  const raw = await app.request(url, init);

  let json: T;
  try {
    json = (await raw.json()) as T;
  } catch {
    json = undefined as T;
  }

  return { status: raw.status, json, raw };
}

export function GET<T = unknown>(
  app: AnyHono,
  path: string,
  options?: RequestOptions,
): Promise<TestResponse<T>> {
  return request<T>(app, "GET", path, undefined, options);
}

export function POST<T = unknown>(
  app: AnyHono,
  path: string,
  body?: unknown,
  options?: RequestOptions,
): Promise<TestResponse<T>> {
  return request<T>(app, "POST", path, body, options);
}

export function PATCH<T = unknown>(
  app: AnyHono,
  path: string,
  body?: unknown,
  options?: RequestOptions,
): Promise<TestResponse<T>> {
  return request<T>(app, "PATCH", path, body, options);
}

export function PUT<T = unknown>(
  app: AnyHono,
  path: string,
  body?: unknown,
  options?: RequestOptions,
): Promise<TestResponse<T>> {
  return request<T>(app, "PUT", path, body, options);
}

export function DELETE<T = unknown>(
  app: AnyHono,
  path: string,
  options?: RequestOptions,
): Promise<TestResponse<T>> {
  return request<T>(app, "DELETE", path, undefined, options);
}
