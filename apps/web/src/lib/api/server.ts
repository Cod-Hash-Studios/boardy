import "server-only";
import {
  type ApiRoute,
  type PathOf,
  type PathParamsOf,
  pathOf,
  type ResponseOf,
  SESSION_REFRESH_HEADER,
} from "@app/types";
import { fetchWithin, UnansweredError } from "@app/utils/outbound";
import { headers } from "next/headers";
import { serverEnv } from "@/config/env";
import { relayedHeaders } from "@/lib/request-headers";

/**
 * A Server Component reaches the API by forwarding the session cookie of the incoming request.
 * The browser only talks to the web app, so the cookie belongs to this origin.
 */
export class ApiUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("API unavailable");
    this.name = "ApiUnavailableError";
    this.cause = cause;
  }
}

/**
 * The headers every session read of a render sends to act as the current user.
 * `null` without a cookie, so callers skip the round trip.
 */
export async function forwardedHeaders(): Promise<Record<string, string> | null> {
  return sessionHeaders(await headers());
}

export function sessionHeaders(incoming: Headers): Record<string, string> | null {
  const cookie = incoming.get("cookie");
  if (!cookie) return null;

  return {
    ...relayedHeaders(incoming),
    cookie,
    "accept-language": incoming.get("accept-language") ?? "",
    // A render cannot hand a renewed cookie back, so the browser's own requests do the refresh.
    [SESSION_REFRESH_HEADER]: "off",
  };
}

/**
 * Without it, a silent API stalls every authenticated route for undici's five minutes.
 * `loading.tsx` cannot cover it: Next blocks navigation on a layout that reads runtime data.
 */
const SERVER_TIMEOUT_MS = 5_000;

export type ServerRead = Extract<ApiRoute, `GET ${string}`>;

/** Its query, then its path's parameters, asked for where the path has one. */
type ServerInput<K extends ServerRead> = [PathParamsOf<PathOf<K>>] extends [never]
  ? [query?: Record<string, string>]
  : [query: Record<string, string>, params: Record<PathParamsOf<PathOf<K>>, string>];

export type ServerAnswer<K extends ServerRead> =
  | { ok: true; status: number; body: ResponseOf<K> }
  | { ok: false; status: number; code: string | null };

/**
 * A typed GET for the reads a render makes outside `@app/data`, which must tell a 401 from an outage.
 * It always relays the visitor's headers, so a public read counts under the visitor's address.
 * `cache: "no-store"` only states intent. The deadline's signal also bypasses Next's memoization.
 */
export async function fetchApi<K extends ServerRead>(
  operation: K,
  requestHeaders: Record<string, string>,
  ...[query = {}, params]: ServerInput<K>
): Promise<ServerAnswer<K>> {
  const search = new URLSearchParams(query).toString();
  const given: Record<string, string> = params ?? {};
  const path = `${pathOf(operation.slice("GET ".length), given)}${search ? `?${search}` : ""}`;
  let response: Response;
  try {
    response = await fetchWithin(SERVER_TIMEOUT_MS, `${serverEnv().API_URL}${path}`, {
      headers: { ...relayedHeaders(await headers()), ...requestHeaders },
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof UnansweredError) throw new ApiUnavailableError(error);
    throw error;
  }
  if (response.ok)
    return { ok: true, status: response.status, body: (await response.json()) as ResponseOf<K> };
  const problem = (await response.json().catch(() => null)) as { code?: unknown } | null;
  return {
    ok: false,
    status: response.status,
    code: typeof problem?.code === "string" ? problem.code : null,
  };
}

/**
 * What a public link opens, or none: one taken back, expired or mistyped answers as a page that is
 * not there, which a refusal for the rate or an API down is never said to be.
 */
export async function readByLink<K extends ServerRead>(
  operation: K,
  ...input: ServerInput<K>
): Promise<ResponseOf<K> | null> {
  const answer = await fetchApi(operation, {}, ...input);
  if (answer.ok) return answer.body;
  if (answer.status === 404 || answer.status === 400) return null;
  throw new ApiUnavailableError(answer.status);
}

export { SERVER_TIMEOUT_MS };
