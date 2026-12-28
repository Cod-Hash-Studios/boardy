import "server-only";
import { publicConfigSchema } from "@app/types/modules/auth/dto";
import { fetchWithin } from "@app/utils/outbound";
import { MINUTE, SECOND } from "@app/utils/time";
import { serverEnv } from "@/config/env";
import { reportError } from "@/lib/observability";
import type { WebPushKeys } from "./push";

/**
 * The web push keys, read from the API's `PublicConfigDTO.push.web` and kept per process.
 * The proxy reads them for every page's CSP. The web follows a key change within `FRESH_MS`.
 * A failed read keeps the last value, or `null` (push off), and retries after `RETRY_MS`.
 */

const FRESH_MS = MINUTE;
const RETRY_MS = 10 * SECOND;
/** Short because a cold start's first page waits on it. */
const READ_TIMEOUT_MS = 2 * SECOND;

let cached: {
  keys: WebPushKeys | null;
  storeOrigin: string | null;
  screensOrigin: string | null;
  hostsAgents: boolean;
  until: number;
} | null = null;
let inFlight: Promise<WebPushKeys | null> | null = null;

const pushSchema = publicConfigSchema.pick({ push: true });
const storageSchema = publicConfigSchema.pick({ storage: true });
const screensSchema = publicConfigSchema.pick({ screens: true });
const hostedSchema = publicConfigSchema.pick({ hostedAgent: true });

async function read(): Promise<WebPushKeys | null> {
  try {
    const response = await fetchWithin(READ_TIMEOUT_MS, `${serverEnv().API_URL}/api/v1/config`, {
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`GET /api/v1/config answered ${response.status}`);
    const body = (await response.json()) as { data?: unknown };
    // An API older than web push sends no `push`, which means off.
    const parsed = pushSchema.safeParse(body.data);
    const keys = parsed.success ? parsed.data.push.web : null;
    // An API older than the store origin sends none, and the CSP then names none.
    const storage = storageSchema.safeParse(body.data);
    const storeOrigin = storage.success ? storage.data.storage.readOrigin : null;
    // An API older than the screens' origin sends none, and the CSP then frames our origin alone.
    const screens = screensSchema.safeParse(body.data);
    const screensOrigin = screens.success ? screens.data.screens.origin : null;
    // An API older than the hosted agent sends none, and the web then shows nothing of it.
    const hostsAgents = hostedSchema.safeParse(body.data).data?.hostedAgent ?? false;
    cached = { keys, storeOrigin, screensOrigin, hostsAgents, until: Date.now() + FRESH_MS };
    return keys;
  } catch (error) {
    reportError("the web could not read whether push is configured", error);
    const keys = cached?.keys ?? null;
    cached = {
      keys,
      storeOrigin: cached?.storeOrigin ?? null,
      screensOrigin: cached?.screensOrigin ?? null,
      hostsAgents: cached?.hostsAgents ?? false,
      until: Date.now() + RETRY_MS,
    };
    return keys;
  }
}

export async function webPushKeys(): Promise<WebPushKeys | null> {
  if (cached) {
    // A stale value is still answered while it is read again: only a cold start waits.
    if (cached.until <= Date.now()) void readAgain();
    return cached.keys;
  }
  return readAgain();
}

/** The store's signed-URL origin for the CSP's `img-src`, read in the same answer as the push keys. */
export async function storeReadOrigin(): Promise<string | null> {
  await webPushKeys();
  return cached?.storeOrigin ?? null;
}

/** The screens' own origin for the CSP's `frame-src` and `img-src`, read in the same answer. */
export async function screensOrigin(): Promise<string | null> {
  await webPushKeys();
  return cached?.screensOrigin ?? null;
}

/** Whether a person may plug an agent in from the browser, read in the same answer. */
export async function hostsAgents(): Promise<boolean> {
  await webPushKeys();
  return cached?.hostsAgents ?? false;
}

function readAgain(): Promise<WebPushKeys | null> {
  inFlight ??= read().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** A test seam: the next read asks the API. */
export function forgetPushKeys(): void {
  cached = null;
  inFlight = null;
}

/** A test seam: awaits the read behind a stale answer. */
export function pushKeysRead(): Promise<unknown> {
  return inFlight ?? Promise.resolve();
}
