import { HOUR, secondsOf } from "@app/utils/time";
import { unverifiedClaims } from "../../common/jwt";
import { fetchWithin } from "../../common/outbound";

/**
 * The server's side of Google sign-in: the code exchange and the ID token's check. Better Auth
 * handles the browser's side (`modules/auth/config.ts`).
 *
 * This replaces Better Auth's own exchange, which has no deadline and no way to set one. A Google
 * that never answered would hold the sign-in until the runtime gave up.
 */

export const GOOGLE_AUTHORIZATION_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/** The discovery `issuer` and its legacy form. */
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

const EXCHANGE_TIMEOUT_MS = 10_000;

/** Clock skew tolerated on `exp` and `iat`, as Better Auth's own check allows. */
const CLOCK_TOLERANCE_SECONDS = 30;

/** Google's ID tokens live an hour. */
const MAX_TOKEN_AGE_SECONDS = secondsOf(HOUR);

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

export interface GoogleSignIn {
  /** Throws when Google refuses, redirects, or misses the deadline (`UnansweredError`). */
  exchangeCode(input: {
    code: string;
    codeVerifier?: string;
    redirectURI: string;
  }): Promise<Record<string, unknown>>;
  /** `null` when the token is not one for this client. */
  identityOf(idToken: unknown): GoogleIdentity | null;
}

export function createGoogleSignIn(options: {
  clientId: string;
  clientSecret: string;
  timeoutMs?: number;
  /** A test points it at a stand-in. */
  tokenUrl?: string;
}): GoogleSignIn {
  const tokenUrl = options.tokenUrl ?? GOOGLE_TOKEN_URL;
  return {
    async exchangeCode({ code, codeVerifier, redirectURI }) {
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectURI,
        client_id: options.clientId,
        client_secret: options.clientSecret,
      });
      if (codeVerifier) body.set("code_verifier", codeVerifier);
      const response = await fetchWithin(options.timeoutMs ?? EXCHANGE_TIMEOUT_MS, tokenUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body,
        // The endpoint is fixed, so a redirect is never followed.
        redirect: "manual",
      });
      if (!response.ok) {
        throw new Error(`Google's token endpoint answered ${response.status}`);
      }
      const answer: unknown = await response.json();
      if (answer === null || typeof answer !== "object" || Array.isArray(answer)) {
        throw new Error("Google's token endpoint answered no JSON object");
      }
      return answer as Record<string, unknown>;
    },

    /**
     * Checks issuer, audience, expiry and age as OpenID Connect Core §3.1.3.7 asks. The signature
     * is not checked: step 6 lets TLS stand in when the token comes straight from the endpoint.
     */
    identityOf(idToken) {
      const claims = unverifiedClaims(idToken);
      if (!claims) return null;
      const { iss, aud, azp, exp, iat, sub, email, email_verified, name, picture } = claims;
      if (typeof iss !== "string" || !GOOGLE_ISSUERS.has(iss)) return null;
      const audiences = Array.isArray(aud) ? aud : [aud];
      if (!audiences.includes(options.clientId)) return null;
      if (audiences.length > 1 && azp !== options.clientId) return null;
      const now = secondsOf(Date.now());
      if (typeof exp !== "number" || exp + CLOCK_TOLERANCE_SECONDS < now) return null;
      if (typeof iat !== "number" || iat - CLOCK_TOLERANCE_SECONDS > now) return null;
      if (now - iat > MAX_TOKEN_AGE_SECONDS + CLOCK_TOLERANCE_SECONDS) return null;
      if (typeof sub !== "string" || sub.length === 0) return null;
      if (typeof email !== "string" || email.length === 0) return null;
      return {
        sub,
        email,
        // Anything but an explicit `true` is an address Google does not vouch for.
        emailVerified: email_verified === true,
        ...(typeof name === "string" ? { name } : {}),
        ...(typeof picture === "string" ? { picture } : {}),
      };
    },
  };
}
