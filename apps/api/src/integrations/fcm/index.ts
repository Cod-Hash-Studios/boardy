import { HOUR, MINUTE, SECOND, secondsOf } from "@app/utils/time";
import { importPKCS8, SignJWT } from "jose";
import { attemptSignal } from "../../common/job-context";
import { fetchWithin, readAtMost, retryAfterMs, UnansweredError } from "../../common/outbound";
import { env } from "../../config/env";

/**
 * Firebase Cloud Messaging HTTP v1, without an SDK. The service account signs a JWT that Google
 * exchanges for an hour's bearer token, kept per sender and fetched again once on a 401.
 */

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const FCM_BASE_URL = "https://fcm.googleapis.com";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

/**
 * Per request. A send makes four requests at most (token and send, twice on a 401), so 12 s at
 * worst stays within the 15 s its sender declares to the drain's lease.
 */
export const FCM_TIMEOUT_MS = 3 * SECOND;
/** Covers a local clock ahead of Google's. */
const BACKDATE_SECONDS = 60;
const RENEW_BEFORE_MS = 5 * MINUTE;
/** Google's errors are a few hundred bytes. */
const ANSWER_BYTES = 64 * 1024;

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  /** The service account's PKCS #8 key, in PEM. */
  privateKey: string;
  baseUrl?: string;
  tokenUrl?: string;
  /** For tests. */
  now?: () => number;
}

export interface PushMessage {
  /** The Firebase Installation ID FCM sends to (`Message.fid`). */
  fid: string;
  title: string;
  body: string;
  /** Strings alone, as FCM takes them. */
  data: Record<string, string>;
  /** The notification's id, so a resend after a lease replaces the first on the device. */
  collapseKey: string;
  androidChannel: string;
  badge: number;
}

/**
 * `dead` means the address reaches no one any more. `failed` is a message FCM will never take.
 * `credentials` is a key the deployment must fix. `transient` is retried after a wait.
 */
export type FcmOutcome =
  | { kind: "sent"; name: string }
  | { kind: "dead"; code: string }
  | { kind: "failed"; code: string }
  | { kind: "credentials"; code: string }
  | { kind: "transient"; code: string; retryAfterMs?: number };

export interface FcmSender {
  send(message: PushMessage): Promise<FcmOutcome>;
}

/** Reads the `FcmError` detail, or Google's bare `status` when there is none. */
function errorCodeOf(body: unknown): string | null {
  const error = (body as { error?: { status?: unknown; details?: unknown } } | null)?.error;
  if (!error) return null;
  if (Array.isArray(error.details))
    for (const detail of error.details) {
      const code = (detail as { errorCode?: unknown } | null)?.errorCode;
      if (typeof code === "string") return code;
    }
  return typeof error.status === "string" ? error.status : null;
}

const DEAD = new Set(["UNREGISTERED", "SENDER_ID_MISMATCH"]);
/**
 * Errors the deployment must fix, the same for every message. The bare codes count only without
 * an `FcmError` detail: the service account lacks the messaging role, or the project id is wrong.
 */
const CREDENTIALS = new Set(["THIRD_PARTY_AUTH_ERROR", "THIRD_PARTY_PERMISSION_DENIED"]);
const BARE_CREDENTIALS = new Set(["PERMISSION_DENIED", "NOT_FOUND"]);

/** An `FcmError` detail marks FCM's own error, not Google's around it. */
function hasFcmError(body: unknown): boolean {
  const details = (body as { error?: { details?: unknown } } | null)?.error?.details;
  return (
    Array.isArray(details) &&
    details.some(
      (detail) => typeof (detail as { errorCode?: unknown } | null)?.errorCode === "string",
    )
  );
}
const TRANSIENT = new Set(["QUOTA_EXCEEDED", "UNAVAILABLE", "INTERNAL"]);

export function outcomeOf(
  status: number,
  body: unknown,
  headers: Record<string, string>,
): Exclude<FcmOutcome, { kind: "sent" }> {
  const code = errorCodeOf(body) ?? `HTTP_${status}`;
  if (DEAD.has(code)) return { kind: "dead", code };
  if (CREDENTIALS.has(code)) return { kind: "credentials", code };
  if (!hasFcmError(body) && (BARE_CREDENTIALS.has(code) || status === 403 || status === 404))
    return { kind: "credentials", code };
  if (TRANSIENT.has(code) || status === 429 || status >= 500) {
    const wait = retryAfterMs(headers);
    return { kind: "transient", code, ...(wait !== null ? { retryAfterMs: wait } : {}) };
  }
  return { kind: "failed", code };
}

/** Addressed by FID, never by the deprecated registration token. */
export function fcmMessage(message: PushMessage): Record<string, unknown> {
  return {
    fid: message.fid,
    notification: { title: message.title, body: message.body },
    data: message.data,
    android: {
      collapse_key: message.collapseKey,
      notification: {
        channel_id: message.androidChannel,
        tag: message.collapseKey,
        notification_count: message.badge,
      },
    },
    apns: {
      headers: { "apns-collapse-id": message.collapseKey },
      payload: { aps: { badge: message.badge, "mutable-content": 1 } },
    },
    webpush: { notification: { tag: message.collapseKey } },
  };
}

function headersOf(response: Response): Record<string, string> {
  return Object.fromEntries(response.headers.entries());
}

async function jsonOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

class TokenRefused extends Error {
  readonly outcome: Exclude<FcmOutcome, { kind: "sent" }>;
  constructor(outcome: Exclude<FcmOutcome, { kind: "sent" }>) {
    super(`Google's token endpoint refused: ${outcome.code}`);
    this.outcome = outcome;
  }
}

export function createFcmSender(config: FcmConfig): FcmSender {
  const tokenUrl = config.tokenUrl ?? GOOGLE_TOKEN_URL;
  const sendUrl = `${config.baseUrl ?? FCM_BASE_URL}/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`;
  const now = config.now ?? Date.now;
  let key: ReturnType<typeof importPKCS8> | null = null;
  let held: { token: string; renewAt: number } | null = null;
  let inFlight: Promise<string> | null = null;

  async function fetchToken(): Promise<string> {
    key ??= importPKCS8(config.privateKey, "RS256");
    const issuedAt = Math.floor(now() / SECOND) - BACKDATE_SECONDS;
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(config.clientEmail)
      .setSubject(config.clientEmail)
      .setAudience(tokenUrl)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + secondsOf(HOUR))
      .sign(await key);
    const response = await fetchWithin(
      FCM_TIMEOUT_MS,
      tokenUrl,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
        redirect: "manual",
        signal: attemptSignal(),
      },
      readAtMost(ANSWER_BYTES),
    );
    const body = (await jsonOf(response)) as { access_token?: unknown; expires_in?: unknown };
    if (response.status !== 200 || typeof body?.access_token !== "string") {
      // A refused key or account is the deployment's to fix. Anything else passes.
      const refused = response.status === 400 || response.status === 401;
      throw new TokenRefused(
        refused
          ? { kind: "credentials", code: "TOKEN_REFUSED" }
          : { kind: "transient", code: `TOKEN_HTTP_${response.status}` },
      );
    }
    const lifetime = typeof body.expires_in === "number" ? body.expires_in * SECOND : HOUR;
    held = { token: body.access_token, renewAt: now() + lifetime - RENEW_BEFORE_MS };
    return body.access_token;
  }

  /** One request in flight, however many sends wait on it. */
  function token(): Promise<string> {
    if (held && now() < held.renewAt) return Promise.resolve(held.token);
    inFlight ??= fetchToken().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  async function post(message: PushMessage, bearer: string): Promise<Response> {
    return fetchWithin(
      FCM_TIMEOUT_MS,
      sendUrl,
      {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify({ message: fcmMessage(message) }),
        redirect: "manual",
        signal: attemptSignal(),
      },
      readAtMost(ANSWER_BYTES),
    );
  }

  return {
    async send(message) {
      try {
        let response = await post(message, await token());
        if (response.status === 401) {
          // Our token was revoked or expired early: fetch it again, once.
          held = null;
          response = await post(message, await token());
        }
        const body = await jsonOf(response);
        if (response.status === 200) {
          const name = (body as { name?: unknown } | null)?.name;
          return { kind: "sent", name: typeof name === "string" ? name : "" };
        }
        if (response.status === 401 && errorCodeOf(body) !== "THIRD_PARTY_AUTH_ERROR")
          return { kind: "transient", code: "UNAUTHENTICATED" };
        return outcomeOf(response.status, body, headersOf(response));
      } catch (error) {
        if (error instanceof TokenRefused) return error.outcome;
        if (error instanceof UnansweredError) return { kind: "transient", code: error.reason };
        throw error;
      }
    },
  };
}

/** `null` while `FCM_*` is unset, which turns push off. */
export function fcmFromEnv(): FcmSender | null {
  return env.fcm ? createFcmSender(env.fcm) : null;
}
