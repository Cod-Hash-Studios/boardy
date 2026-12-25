import { HOUR, SECOND, secondsOf } from "@app/utils/time";
import {
  createRemoteJWKSet,
  customFetch,
  errors,
  type JWTPayload,
  type JWTVerifyGetKey,
  jwtVerify,
} from "jose";
import { fetchWithin, UnansweredError } from "../../common/outbound";

/**
 * Checks the ID tokens Google's and Apple's native sheets give the app (decision 0021), as
 * OpenID Connect Core §3.1.3.7 asks. `jose` does the check, so nothing here reads a token by hand.
 *
 * `jose` caches each key set an hour and refetches it for an unknown key id, which covers rotation.
 */

export const GOOGLE_KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
export const APPLE_KEYS_URL = "https://appleid.apple.com/auth/keys";

/** The discovery `issuer` and its legacy form. */
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const APPLE_ISSUERS = ["https://appleid.apple.com"];

const KEYS_TIMEOUT_MS = 5 * SECOND;
const CLOCK_TOLERANCE_SECONDS = 30;
/** Google's tokens live an hour, Apple's less. */
const MAX_TOKEN_AGE_SECONDS = secondsOf(HOUR);

export type IdTokenVendor = "google" | "apple";

export interface IdTokenIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export interface IdTokenClients {
  /** What `aud` may name. */
  audiences: readonly string[];
  /** What `azp` may name when present: every client of the product. */
  parties: readonly string[];
}

export type IdTokenCheck =
  | { valid: true; identity: IdTokenIdentity }
  | { valid: false; reason: string };

/** One per address, so `jose` keeps each one's cache across calls. */
const keySets = new Map<string, JWTVerifyGetKey>();

function keySet(url: string): JWTVerifyGetKey {
  let set = keySets.get(url);
  if (!set) {
    set = createRemoteJWKSet(new URL(url), {
      timeoutDuration: KEYS_TIMEOUT_MS,
      cacheMaxAge: HOUR,
      cooldownDuration: 30 * SECOND,
      // A non-200 counts as unreachable. Otherwise `jose` throws a plain error, read as a bad token.
      [customFetch]: async (input, init) => {
        const response = await fetchWithin(KEYS_TIMEOUT_MS, input, { ...init, redirect: "manual" });
        if (response.status !== 200) {
          throw new UnansweredError(
            "network",
            new Error(`the key set answered ${response.status}`),
          );
        }
        return response;
      },
    });
    keySets.set(url, set);
  }
  return set;
}

/** The app gives the sheet this hash, so the token holds it rather than the raw nonce. */
async function hashOf(nonce: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce));
  return Buffer.from(digest).toString("hex");
}

/** Only an explicit `true`: Apple writes it as a string, Google as a boolean. */
function verified(value: unknown): boolean {
  return value === true || value === "true";
}

/** Throws `UnansweredError` when the keys are unreachable, so the caller answers unavailable, not refused. */
export async function checkIdToken(
  vendor: IdTokenVendor,
  token: string,
  nonce: string | undefined,
  clients: IdTokenClients,
  keysUrl: string,
): Promise<IdTokenCheck> {
  if (!nonce) return { valid: false, reason: "no nonce posted" };
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, keySet(keysUrl), {
      algorithms: ["RS256"],
      issuer: vendor === "google" ? GOOGLE_ISSUERS : APPLE_ISSUERS,
      audience: [...clients.audiences],
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      maxTokenAge: MAX_TOKEN_AGE_SECONDS,
      requiredClaims: ["iss", "sub", "aud", "exp", "iat"],
    }));
  } catch (error) {
    const unanswered = error instanceof UnansweredError ? error : unansweredCause(error);
    if (unanswered) throw unanswered;
    return { valid: false, reason: error instanceof Error ? error.name : "invalid" };
  }
  const { aud, azp, sub, email, email_verified, name } = payload as JWTPayload & {
    azp?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
  };
  // §3.1.3.7: several audiences require `azp`, and a present `azp` must be one of our clients.
  if (Array.isArray(aud) && aud.length > 1 && azp === undefined) {
    return { valid: false, reason: "several audiences and no azp" };
  }
  if (azp !== undefined && !(typeof azp === "string" && clients.parties.includes(azp))) {
    return { valid: false, reason: "azp of another client" };
  }
  if (typeof payload.nonce !== "string" || payload.nonce !== (await hashOf(nonce))) {
    return { valid: false, reason: "nonce" };
  }
  if (typeof sub !== "string" || sub.length === 0) return { valid: false, reason: "no sub" };
  if (typeof email !== "string" || email.length === 0) return { valid: false, reason: "no email" };
  return {
    valid: true,
    identity: {
      sub,
      email: email.toLowerCase(),
      emailVerified: verified(email_verified),
      ...(typeof name === "string" && name.length > 0 ? { name } : {}),
    },
  };
}

/** Unwraps a key fetch failure from `jose`'s own error. */
function unansweredCause(error: unknown): UnansweredError | null {
  if (error instanceof errors.JWKSTimeout) return new UnansweredError("timeout", error);
  let cause: unknown = error;
  for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
    if (cause instanceof UnansweredError) return cause;
    cause = cause.cause;
  }
  return null;
}
