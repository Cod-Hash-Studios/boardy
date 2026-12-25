import "server-only";
import { fetchWithin, OversizedAnswer, readAtMost, UnansweredError } from "@app/utils/outbound";
import { SECOND } from "@app/utils/time";

/**
 * Relays Sentry's browser envelopes (`tunnel`), so the page connects to its own origin alone.
 * An envelope whose DSN is not ours is refused 400. Only the content type is sent on: no cookie,
 * no `Authorization`, no client address. Only the status and the rate-limit headers come back.
 * The path names no vendor, since blockers list vendor names.
 */

/** Far above an error envelope. The template sends no replay. */
export const RELAY_MAX_BYTES = 1024 * 1024;
const RELAY_TIMEOUT_MS = 10 * SECOND;
const ANSWER_MAX_BYTES = 16 * 1024;
/** The SDK reads its back-off from these. */
const ANSWER_HEADERS = ["x-sentry-rate-limits", "retry-after"] as const;

interface RelaySettings {
  /** `NEXT_PUBLIC_SENTRY_DSN`. Unset, nothing is relayed. */
  dsn: string | undefined;
  timeoutMs?: number;
}

function projectOf(dsn: string): { id: string; ingest: string } | null {
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return null;
  }
  const project = url.pathname.replace(/^\//, "");
  if (!/^\d+$/.test(project) || url.username === "" || url.password !== "") return null;
  return {
    id: `${url.protocol}//${url.username}@${url.host}/${project}`,
    ingest: `${url.protocol}//${url.host}/api/${project}/envelope/`,
  };
}

const answer = (status: number) =>
  new Response(null, { status, headers: { "cache-control": "no-store" } });

/** The DSN in an envelope's first line. */
function envelopeDsn(body: string): string | null {
  const header = body.slice(0, body.indexOf("\n") === -1 ? body.length : body.indexOf("\n"));
  try {
    const parsed: unknown = JSON.parse(header);
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      "dsn" in parsed &&
      typeof parsed.dsn === "string"
      ? parsed.dsn
      : null;
  } catch {
    return null;
  }
}

/** `null` while no DSN is set. */
export async function relayFaults(
  request: Request,
  settings: RelaySettings,
): Promise<Response | null> {
  const ours = settings.dsn ? projectOf(settings.dsn) : null;
  if (!ours) return null;

  let body: string;
  try {
    body = await (await readAtMost(RELAY_MAX_BYTES)(new Response(request.body))).text();
  } catch (error) {
    if (error instanceof OversizedAnswer) return answer(413);
    throw error;
  }
  const dsn = envelopeDsn(body);
  if (!dsn || projectOf(dsn)?.id !== ours.id) return answer(400);

  const contentType = request.headers.get("content-type");
  try {
    return await fetchWithin(
      settings.timeoutMs ?? RELAY_TIMEOUT_MS,
      ours.ingest,
      {
        method: "POST",
        body,
        headers: contentType ? { "content-type": contentType } : {},
        redirect: "manual",
        cache: "no-store",
      },
      async (upstream) => {
        await readAtMost(ANSWER_MAX_BYTES)(upstream);
        const relayed = answer(upstream.status);
        for (const name of ANSWER_HEADERS) {
          const value = upstream.headers.get(name);
          if (value !== null) relayed.headers.set(name, value);
        }
        return relayed;
      },
    );
  } catch (error) {
    if (error instanceof UnansweredError) return answer(error.reason === "timeout" ? 504 : 502);
    if (error instanceof OversizedAnswer) return answer(502);
    throw error;
  }
}
