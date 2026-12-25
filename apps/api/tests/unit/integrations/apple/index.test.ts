import { describe, expect, it } from "bun:test";
import { peerPerTest } from "@app/testing/peer";
import { UnansweredError } from "@app/utils/outbound";
import { exportPKCS8, generateKeyPair } from "jose";
import { createAppleSignIn } from "../../../../src/integrations/apple";

/**
 * A local stand-in for Apple's token endpoint, to test the web's exchange when Apple is late or
 * refuses, and which ID tokens it accepts. The client secret's signature is checked end to end
 * in `tests/integration/modules/auth/apple-web.test.ts`.
 */
const peer = peerPerTest();

const { privateKey } = await generateKeyPair("ES256", { extractable: true });
const CLIENT = {
  clientId: "com.example.web",
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: await exportPKCS8(privateKey),
};
const exchange = { code: "code-1", codeVerifier: "verifier-1", redirectURI: "https://app.test/cb" };

function idToken(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256", kid: "k" })}.${part(claims)}.signature`;
}

const now = () => Math.floor(Date.now() / 1000);
const valid = () => ({
  iss: "https://appleid.apple.com",
  aud: CLIENT.clientId,
  sub: "001234.abcd",
  email: "Claire@privaterelay.example",
  email_verified: "true",
  iat: now(),
  exp: now() + 600,
});

describe("the Apple code exchange", () => {
  it("gives up on a token endpoint that does not answer in time", async () => {
    const tokenUrl = `${await peer(
      () => new Promise((resolve) => setTimeout(() => resolve(Response.json({})), 3_000)),
    )}/token`;
    const failure = await createAppleSignIn({ ...CLIENT, tokenUrl, timeoutMs: 100 })
      .exchangeCode(exchange)
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(failure).toBeInstanceOf(UnansweredError);
    expect((failure as UnansweredError).reason).toBe("timeout");
  });

  it("sends the code, its verifier and a client secret the team's key signed", async () => {
    let sent: URLSearchParams | null = null;
    const tokenUrl = `${await peer(async (request) => {
      sent = new URLSearchParams(await request.text());
      return Response.json({ access_token: "at", id_token: "it" });
    })}/token`;
    expect(await createAppleSignIn({ ...CLIENT, tokenUrl }).exchangeCode(exchange)).toEqual({
      access_token: "at",
      id_token: "it",
    });
    const form = Object.fromEntries(sent ?? []);
    expect(form).toMatchObject({
      grant_type: "authorization_code",
      code: "code-1",
      code_verifier: "verifier-1",
      redirect_uri: "https://app.test/cb",
      client_id: CLIENT.clientId,
    });
    const [header, claims] = (form.client_secret ?? "")
      .split(".")
      .slice(0, 2)
      .map((part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")));
    expect(header).toEqual({ alg: "ES256", kid: CLIENT.keyId });
    expect(claims).toMatchObject({
      iss: CLIENT.teamId,
      sub: CLIENT.clientId,
      aud: "https://appleid.apple.com",
    });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(300);
  });

  it("fails when Apple refuses the code, and follows no redirect", async () => {
    const refused = `${await peer(() => Response.json({ error: "invalid_grant" }, { status: 400 }))}/token`;
    await expect(
      createAppleSignIn({ ...CLIENT, tokenUrl: refused }).exchangeCode(exchange),
    ).rejects.toThrow("Apple's token endpoint answered 400");
    const redirected = `${await peer(
      () => new Response(null, { status: 307, headers: { location: "/elsewhere" } }),
    )}/token`;
    await expect(
      createAppleSignIn({ ...CLIENT, tokenUrl: redirected }).exchangeCode(exchange),
    ).rejects.toThrow("Apple's token endpoint answered 307");
  });
});

describe("the ID token of the exchange", () => {
  const identityOf = (claims: Record<string, unknown>) =>
    createAppleSignIn(CLIENT).identityOf(idToken(claims));

  it("names who signed in, and whether Apple vouches for the address", () => {
    expect(identityOf(valid())).toEqual({
      sub: "001234.abcd",
      email: "claire@privaterelay.example",
      emailVerified: true,
    });
    expect(identityOf({ ...valid(), email_verified: true })?.emailVerified).toBe(true);
    expect(identityOf({ ...valid(), email_verified: "false" })?.emailVerified).toBe(false);
    expect(identityOf({ ...valid(), email_verified: undefined })?.emailVerified).toBe(false);
  });

  it("refuses a token another issuer or another client holds", () => {
    expect(identityOf({ ...valid(), iss: "https://appleid.apple.com.evil.example" })).toBeNull();
    expect(identityOf({ ...valid(), aud: "com.example.app" })).toBeNull();
    expect(identityOf({ ...valid(), aud: [CLIENT.clientId, "another"] })).toBeNull();
  });

  it("refuses an expired, an old or a future token, or one naming nobody", () => {
    expect(identityOf({ ...valid(), exp: now() - 120 })).toBeNull();
    expect(identityOf({ ...valid(), iat: now() - 2 * 3600, exp: now() + 60 })).toBeNull();
    expect(identityOf({ ...valid(), iat: now() + 600 })).toBeNull();
    expect(identityOf({ ...valid(), sub: "" })).toBeNull();
    expect(identityOf({ ...valid(), email: undefined })).toBeNull();
    expect(createAppleSignIn(CLIENT).identityOf("not-a-jwt")).toBeNull();
  });
});
