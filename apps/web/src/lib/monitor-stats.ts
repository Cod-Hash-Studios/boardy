import "server-only";
import { problemDetails } from "@app/types";
import { MONITOR_KEY_HEADER, sameToken } from "@app/utils/metrics";
import { fetchWithin, readAtMost } from "@app/utils/outbound";
import { SECOND } from "@app/utils/time";
import type { ServerEnv } from "@/config/env";

/**
 * Relays the monitor' `/internal/stats` to the API, which has no public domain (see `lib/metrics.ts`).
 * Without the key, the proxy treats the request as an unknown page path and sends nothing on.
 * The relay forwards only the window and the key: no cookie, no `Authorization`, no client address.
 */

const STATS_PATH = "/internal/stats";
/** Shorter than the monitor' own collection timeout. */
const RELAY_TIMEOUT_MS = 5 * SECOND;
/** Far above the figures, which weigh a few hundred bytes. */
const RELAY_MAX_BYTES = 64 * 1024;

const answer = (body: unknown, status: number) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

const unanswered = () =>
  answer(
    problemDetails({ code: "BAD_GATEWAY", detail: "The API did not answer the figures" }),
    502,
  );

/** A GET of the stats path with the key. Only this reaches the route. The proxy treats any other as a page path. */
export function servesStats(request: Request, env: ServerEnv): boolean {
  const key = env.MONITOR_STATS_KEY;
  if (!key || request.method !== "GET") return false;
  if (new URL(request.url).pathname !== STATS_PATH) return false;
  return sameToken(request.headers.get(MONITOR_KEY_HEADER), key);
}

/**
 * The API's status and JSON body as they came, or a 502 on no answer, a redirect, an oversize or non-JSON body.
 * `null` when `request` is not the monitor' read.
 */
export async function answerStats(request: Request, env: ServerEnv): Promise<Response | null> {
  const key = env.MONITOR_STATS_KEY;
  if (!key || !servesStats(request, env)) return null;
  const target = new URL(STATS_PATH, env.API_URL);
  const hours = new URL(request.url).searchParams.get("window_hours");
  if (hours !== null) target.searchParams.set("window_hours", hours);
  try {
    const relayed = await fetchWithin(
      RELAY_TIMEOUT_MS,
      target,
      { headers: { [MONITOR_KEY_HEADER]: key }, redirect: "manual", cache: "no-store" },
      async (response) => {
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          return null;
        }
        const read = await readAtMost(RELAY_MAX_BYTES)(response);
        return { status: read.status, body: (await read.json()) as unknown };
      },
    );
    return relayed ? answer(relayed.body, relayed.status) : unanswered();
  } catch {
    return unanswered();
  }
}
