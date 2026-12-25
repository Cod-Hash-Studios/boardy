import "server-only";
import { MONITOR_TOKEN_HEADER, processMetrics, sameToken } from "@app/utils/metrics";
import { fetchWithin, readAtMost } from "@app/utils/outbound";
import { SECOND } from "@app/utils/time";
import type { ServerEnv } from "@/config/env";

/**
 * `/internal/metrics` serves the web's own metrics and relays the API's and the worker's,
 * which have no public domain. Without the monitor' token, the proxy treats the request as an unknown page path.
 * The relay forwards only the token: no cookie, no `Authorization`, no client address.
 */

const RELAYED = {
  api: (env: ServerEnv) => env.API_URL,
  worker: (env: ServerEnv) => env.WORKER_URL,
} as const;

/** Shorter than the monitor' own check timeout. */
const RELAY_TIMEOUT_MS = 5 * SECOND;
/** Far above a metrics body, which weighs a few hundred bytes. */
const RELAY_MAX_BYTES = 64 * 1024;

const answer = (body: unknown) => Response.json(body, { headers: { "cache-control": "no-store" } });

/**
 * Any failure answers `{ status: "down" }`. the monitor would read a failed relay as no metrics at all,
 * and the API and the worker are watched through this answer alone.
 */
async function relay(base: string, token: string): Promise<Response> {
  try {
    const metrics = await fetchWithin(
      RELAY_TIMEOUT_MS,
      new URL("/internal/metrics", base),
      { headers: { [MONITOR_TOKEN_HEADER]: token }, redirect: "manual", cache: "no-store" },
      async (response) => {
        if (response.ok)
          return (await (await readAtMost(RELAY_MAX_BYTES)(response)).json()) as unknown;
        await response.body?.cancel();
        return null;
      },
    );
    return answer(metrics ?? { status: "down" });
  } catch {
    return answer({ status: "down" });
  }
}

const METRICS_PATH = /^\/internal\/metrics(?:\/[^/]+)?$/;

/** A GET of a metrics path with the token. Only this reaches the routes. The proxy treats any other as a page path. */
export function servesMetrics(request: Request, env: ServerEnv): boolean {
  const token = env.MONITOR_TOKEN;
  if (!token || request.method !== "GET") return false;
  if (!METRICS_PATH.test(new URL(request.url).pathname)) return false;
  return sameToken(request.headers.get(MONITOR_TOKEN_HEADER), token);
}

export async function answerMetrics(
  request: Request,
  env: ServerEnv,
  service?: string,
): Promise<Response | null> {
  const token = env.MONITOR_TOKEN;
  if (!token || !servesMetrics(request, env)) return null;
  if (service === undefined) return answer({ status: "ok", ...processMetrics(env.RELEASE) });
  const base = Object.hasOwn(RELAYED, service)
    ? RELAYED[service as keyof typeof RELAYED](env)
    : undefined;
  return base ? relay(base, token) : null;
}
