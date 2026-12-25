import { describe, expect, it } from "bun:test";
import { peerPerTest } from "@app/testing/peer";
import { UnansweredError } from "@app/utils/outbound";
import { createGoogleSignIn } from "../../../../src/integrations/google";

/**
 * A local stand-in for Google's token endpoint, to test the sign-in when Google is late,
 * refuses or redirects, and which ID tokens it accepts.
 */
const peer = peerPerTest();

const google = async (
  answer: (request: Request) => Response | Promise<Response>,
): Promise<string> => `${await peer(answer)}/token`;

const CLIENT = { clientId: "client-1.apps.googleusercontent.com", clientSecret: "secret-1" };
const exchange = { code: "code-1", codeVerifier: "verifier-1", redirectURI: "https://app.test/cb" };

/** Unsigned: the signature is not what is checked. */
function idToken(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256", kid: "k" })}.${part(claims)}.signature`;
}

const now = () => Math.floor(Date.now() / 1000);
const valid = () => ({
  iss: "https://accounts.google.com",
  aud: CLIENT.clientId,
  sub: "1234567890",
  email: "claire@gmail.example",
  email_verified: true,
  name: "Claire",
  picture: "https://lh3.googleusercontent.com/a/photo",
  iat: now(),
  exp: now() + 3600,
});

describe("the Google code exchange", () => {
  it("gives up on a token endpoint that does not answer in time", async () => {
    // Answers long after the deadline, so a sign-in without one fails rather than hangs.
    const tokenUrl = await google(
      () => new Promise((resolve) => setTimeout(() => resolve(Response.json({})), 3_000)),
    );
    const failure = await createGoogleSignIn({ ...CLIENT, tokenUrl, timeoutMs: 100 })
      .exchangeCode(exchange)
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(failure).toBeInstanceOf(UnansweredError);
    expect((failure as UnansweredError).reason).toBe("timeout");
    expect(((failure as UnansweredError).cause as Error).name).toBe("TimeoutError");
  });

  it("sends the code, its PKCE verifier and the client's credentials, and answers Google's tokens", async () => {
    let sent: URLSearchParams | null = null;
    const tokenUrl = await google(async (request) => {
      sent = new URLSearchParams(await request.text());
      return Response.json({ access_token: "at", id_token: "it", expires_in: 3599 });
    });
    const answer = await createGoogleSignIn({ ...CLIENT, tokenUrl }).exchangeCode(exchange);
    expect(answer).toEqual({ access_token: "at", id_token: "it", expires_in: 3599 });
    expect(Object.fromEntries(sent ?? [])).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      code_verifier: "verifier-1",
      redirect_uri: "https://app.test/cb",
      client_id: CLIENT.clientId,
      client_secret: CLIENT.clientSecret,
    });
  });

  it("fails when Google refuses the code", async () => {
    const tokenUrl = await google(() => Response.json({ error: "invalid_grant" }, { status: 400 }));
    await expect(
      createGoogleSignIn({ ...CLIENT, tokenUrl }).exchangeCode(exchange),
    ).rejects.toThrow("Google's token endpoint answered 400");
  });

  it("follows no redirect, which would send the code elsewhere", async () => {
    let followed = false;
    const tokenUrl = await google((request) => {
      if (new URL(request.url).pathname === "/elsewhere") {
        followed = true;
        return Response.json({ access_token: "at" });
      }
      return new Response(null, { status: 307, headers: { location: "/elsewhere" } });
    });
    await expect(
      createGoogleSignIn({ ...CLIENT, tokenUrl }).exchangeCode(exchange),
    ).rejects.toThrow("Google's token endpoint answered 307");
    expect(followed).toBe(false);
  });
});

describe("the ID token of the exchange", () => {
  const identityOf = (claims: Record<string, unknown>) =>
    createGoogleSignIn(CLIENT).identityOf(idToken(claims));

  it("names who signed in, and whether Google vouches for the address", () => {
    expect(identityOf(valid())).toEqual({
      sub: "1234567890",
      email: "claire@gmail.example",
      emailVerified: true,
      name: "Claire",
      picture: "https://lh3.googleusercontent.com/a/photo",
    });
    // Only Google's explicit `true` vouches for it.
    expect(identityOf({ ...valid(), email_verified: "true" })?.emailVerified).toBe(false);
    expect(identityOf({ ...valid(), email_verified: undefined })?.emailVerified).toBe(false);
    expect(identityOf({ ...valid(), iss: "accounts.google.com" })).not.toBeNull();
  });

  it("refuses a token another issuer, or another client, holds", () => {
    expect(identityOf({ ...valid(), iss: "https://accounts.google.com.evil.example" })).toBeNull();
    expect(identityOf({ ...valid(), aud: "another-client" })).toBeNull();
    // Several audiences: the authorized party must be this client.
    expect(identityOf({ ...valid(), aud: [CLIENT.clientId, "another"] })).toBeNull();
    expect(
      identityOf({ ...valid(), aud: [CLIENT.clientId, "another"], azp: CLIENT.clientId }),
    ).not.toBeNull();
  });

  it("refuses an expired, an old or a future token", () => {
    expect(identityOf({ ...valid(), exp: now() - 120 })).toBeNull();
    expect(identityOf({ ...valid(), iat: now() - 2 * 3600, exp: now() + 60 })).toBeNull();
    expect(identityOf({ ...valid(), iat: now() + 600 })).toBeNull();
  });

  it("refuses a token naming nobody, or that is no token", () => {
    expect(identityOf({ ...valid(), sub: "" })).toBeNull();
    expect(identityOf({ ...valid(), email: undefined })).toBeNull();
    expect(createGoogleSignIn(CLIENT).identityOf(undefined)).toBeNull();
    expect(createGoogleSignIn(CLIENT).identityOf("not-a-jwt")).toBeNull();
  });
});
