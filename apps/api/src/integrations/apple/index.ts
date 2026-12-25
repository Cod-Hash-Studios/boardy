import { HOUR, MINUTE, secondsOf } from "@app/utils/time";
import { importPKCS8, SignJWT } from "jose";
import { unverifiedClaims } from "../../common/jwt";
import { fetchWithin } from "../../common/outbound";

/**
 * The server's side of Sign in with Apple on the web (decision 0021): the code exchange, with a
 * client secret signed by the team's key, and the ID token's check. Better Auth handles the
 * browser's side; the phone's posted token is `integrations/id-tokens`' to check.
 */

export const APPLE_AUTHORIZATION_URL = "https://appleid.apple.com/auth/authorize";
const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token";
const APPLE_ISSUER = "https://appleid.apple.com";

const EXCHANGE_TIMEOUT_MS = 10_000;
const CLOCK_TOLERANCE_SECONDS = 30;
const MAX_TOKEN_AGE_SECONDS = secondsOf(HOUR);
/** Apple accepts a secret of up to six months; one per exchange, short-lived, leaks nothing lasting. */
const CLIENT_SECRET_SECONDS = secondsOf(5 * MINUTE);

export interface AppleWebClient {
  /** The Services ID, the web's client id. */
  clientId: string;
  teamId: string;
  keyId: string;
  /** The `.p8` key, PKCS #8 PEM. */
  privateKey: string;
  timeoutMs?: number;
  /** A test points it at a stand-in. */
  tokenUrl?: string;
}

export interface AppleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
}

export interface AppleSignIn {
  /** Throws when Apple refuses, redirects, or misses the deadline (`UnansweredError`). */
  exchangeCode(input: {
    code: string;
    codeVerifier?: string;
    redirectURI: string;
  }): Promise<Record<string, unknown>>;
  /** `null` when the token is not one for this client. */
  identityOf(idToken: unknown): AppleIdentity | null;
}

export function createAppleSignIn(options: AppleWebClient): AppleSignIn {
  const tokenUrl = options.tokenUrl ?? APPLE_TOKEN_URL;
  let key: ReturnType<typeof importPKCS8> | null = null;

  async function clientSecret(): Promise<string> {
    key ??= importPKCS8(options.privateKey, "ES256");
    const now = secondsOf(Date.now());
    return new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: options.keyId })
      .setIssuer(options.teamId)
      .setSubject(options.clientId)
      .setAudience(APPLE_ISSUER)
      .setIssuedAt(now)
      .setExpirationTime(now + CLIENT_SECRET_SECONDS)
      .sign(await key);
  }

  return {
    async exchangeCode({ code, codeVerifier, redirectURI }) {
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectURI,
        client_id: options.clientId,
        client_secret: await clientSecret(),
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
      if (!response.ok) throw new Error(`Apple's token endpoint answered ${response.status}`);
      const answer: unknown = await response.json();
      if (answer === null || typeof answer !== "object" || Array.isArray(answer)) {
        throw new Error("Apple's token endpoint answered no JSON object");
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
      const { iss, aud, exp, iat, sub, email, email_verified } = claims;
      if (iss !== APPLE_ISSUER) return null;
      const audiences = Array.isArray(aud) ? aud : [aud];
      if (audiences.length !== 1 || audiences[0] !== options.clientId) return null;
      const now = secondsOf(Date.now());
      if (typeof exp !== "number" || exp + CLOCK_TOLERANCE_SECONDS < now) return null;
      if (typeof iat !== "number" || iat - CLOCK_TOLERANCE_SECONDS > now) return null;
      if (now - iat > MAX_TOKEN_AGE_SECONDS + CLOCK_TOLERANCE_SECONDS) return null;
      if (typeof sub !== "string" || sub.length === 0) return null;
      if (typeof email !== "string" || email.length === 0) return null;
      return {
        sub,
        email: email.toLowerCase(),
        // Apple writes it as a boolean or as the string "true".
        emailVerified: email_verified === true || email_verified === "true",
      };
    },
  };
}
