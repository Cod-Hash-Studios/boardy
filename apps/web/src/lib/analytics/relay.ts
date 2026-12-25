import "server-only";
import { fetchWithin, OversizedAnswer, readAtMost, UnansweredError } from "@app/utils/outbound";
import { SECOND } from "@app/utils/time";

/**
 * Relays PostHog's event endpoint `/e`, so the page connects to its own origin alone.
 * A batch passes only when every event names our project key. Anything else is refused 400.
 * Only the content type is sent on, with no query: PostHog sees the web server's address, not the person's.
 * The path names no vendor, since blockers list vendor names.
 */

/** Far above an event batch. The template sends no replay. */
export const RELAY_MAX_BYTES = 512 * 1024;
const RELAY_TIMEOUT_MS = 10 * SECOND;
const ANSWER_MAX_BYTES = 16 * 1024;
const RELAYED_PATHS = new Set(["e"]);

interface RelaySettings {
  /** `NEXT_PUBLIC_POSTHOG_KEY`. Unset, nothing is relayed. */
  key: string | undefined;
  host: string;
  timeoutMs?: number;
}

const answer = (status: number) =>
  new Response(null, { status, headers: { "cache-control": "no-store" } });

function fromBase64(text: string): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(atob(text.trim()), (char) => char.charCodeAt(0)),
    );
  } catch {
    return null;
  }
}

function oursAlone(body: string, key: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
  const { api_key: apiKey, batch } = parsed as { api_key?: unknown; batch?: unknown };
  return (
    apiKey === key &&
    Array.isArray(batch) &&
    batch.length > 0 &&
    batch.every(
      (event: unknown) =>
        typeof event === "object" &&
        event !== null &&
        (event as { properties?: { token?: unknown } }).properties?.token === key,
    )
  );
}

/** `null` while no key was built in. */
export async function relayAnalytics(
  request: Request,
  path: readonly string[],
  settings: RelaySettings,
): Promise<Response | null> {
  if (!settings.key) return null;
  const [endpoint, ...rest] = path;
  if (!endpoint || rest.length > 0 || !RELAYED_PATHS.has(endpoint)) return answer(404);

  let body: string;
  try {
    body = await (await readAtMost(RELAY_MAX_BYTES)(new Response(request.body))).text();
  } catch (error) {
    if (error instanceof OversizedAnswer) return answer(413);
    throw error;
  }
  // A beacon batch arrives in base64 despite `disable_compression` (posthog-js 1.451).
  const beacon = new URL(request.url).searchParams.get("compression") === "base64";
  if (beacon) {
    const decoded = fromBase64(body);
    if (decoded === null) return answer(400);
    body = decoded;
  }
  if (!oursAlone(body, settings.key)) return answer(400);

  const contentType = beacon ? "application/json" : request.headers.get("content-type");
  try {
    return await fetchWithin(
      settings.timeoutMs ?? RELAY_TIMEOUT_MS,
      `${settings.host.replace(/\/+$/, "")}/${endpoint}/`,
      {
        method: "POST",
        body,
        headers: contentType ? { "content-type": contentType } : {},
        redirect: "manual",
        cache: "no-store",
      },
      async (upstream) => {
        await readAtMost(ANSWER_MAX_BYTES)(upstream);
        return answer(upstream.status);
      },
    );
  } catch (error) {
    if (error instanceof UnansweredError) return answer(error.reason === "timeout" ? 504 : 502);
    if (error instanceof OversizedAnswer) return answer(502);
    throw error;
  }
}
