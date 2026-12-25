import { type Peer, startPeer } from "@app/testing/peer";
import { exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import { setSignInOptions } from "../../src/modules/auth/sign-in-options";

/**
 * Google and Apple ID tokens signed by a test key pair. A local peer serves the
 * public key set, which the API fetches as it fetches theirs. The client ids are `.env.test`'s.
 */
export const CLIENTS = {
  googleWeb: "web-client.apps.googleusercontent.com",
  googleIos: "ios-client.apps.googleusercontent.com",
  googleAndroid: "android-client.apps.googleusercontent.com",
  apple: "com.example.testapp",
} as const;

export const GOOGLE_ISSUER = "https://accounts.google.com";
export const APPLE_ISSUER = "https://appleid.apple.com";

/** What the app gives the sign-in sheet, and the token then holds. */
export async function nonceHash(nonce: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce));
  return Buffer.from(digest).toString("hex");
}

export interface SigningKey {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: JWK;
}

export async function signingKey(kid: string): Promise<SigningKey> {
  const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
  return {
    kid,
    privateKey,
    publicJwk: { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" },
  };
}

/** Counts how often it is fetched. */
export interface KeySet {
  peer: Peer;
  url: string;
  hits: () => number;
}

export function serveKeys(keys: readonly SigningKey[]): KeySet {
  let hits = 0;
  const peer = startPeer(() => {
    hits += 1;
    return Response.json({ keys: keys.map((key) => key.publicJwk) });
  });
  return { peer, url: `${peer.origin}/keys`, hits: () => hits };
}

/** Returns the restore. */
export function useKeys(urls: { google: string; apple: string }): () => void {
  return setSignInOptions({ keys: urls });
}

export async function sign(
  key: SigningKey,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {},
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: key.kid, ...header })
    .sign(key.privateKey);
}

const now = () => Math.floor(Date.now() / 1000);

export async function googleClaims(
  platform: "ios" | "android",
  nonce: string,
  claims: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  return {
    iss: GOOGLE_ISSUER,
    // Android's Credential Manager names the web client, with the Android one as `azp`.
    aud: platform === "ios" ? CLIENTS.googleIos : CLIENTS.googleWeb,
    azp: platform === "ios" ? CLIENTS.googleIos : CLIENTS.googleAndroid,
    sub: "google-sub-1",
    email: "claire@gmail.example",
    email_verified: true,
    name: "Claire Martin",
    iat: now(),
    exp: now() + 3600,
    nonce: await nonceHash(nonce),
    ...claims,
  };
}

/** Apple writes `email_verified` as a string. */
export async function appleClaims(
  nonce: string,
  claims: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  return {
    iss: APPLE_ISSUER,
    aud: CLIENTS.apple,
    sub: "001234.apple-sub-1",
    email: "claire@privaterelay.appleid.example",
    email_verified: "true",
    is_private_email: "true",
    nonce_supported: true,
    iat: now(),
    exp: now() + 600,
    nonce: await nonceHash(nonce),
    ...claims,
  };
}

export function unsigned(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.`;
}

/** The algorithm confusion attack: HS256 with the public key's text as the secret. */
export async function confused(key: SigningKey, claims: Record<string, unknown>): Promise<string> {
  const secret = new TextEncoder().encode(JSON.stringify(key.publicJwk));
  return new SignJWT(claims).setProtectedHeader({ alg: "HS256", kid: key.kid }).sign(secret);
}
