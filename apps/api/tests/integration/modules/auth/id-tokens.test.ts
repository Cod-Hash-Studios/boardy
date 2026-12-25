import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { startPeer } from "@app/testing/peer";
import { LIMITS } from "@app/types";
import { eq } from "drizzle-orm";
import { account, user } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import {
  APPLE_ISSUER,
  appleClaims,
  CLIENTS,
  confused,
  googleClaims,
  type KeySet,
  nonceHash,
  type SigningKey,
  serveKeys,
  sign,
  signingKey,
  unsigned,
  useKeys,
} from "../../../helpers/id-tokens";
import { RealAuthClient } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

/**
 * The native app's ID token (decision 0021), checked against a key set a
 * peer serves and each claim OIDC Core §3.1.3.7 asks for.
 */
const app = createTestApp();
const NONCE = "raw-nonce-0123456789";

let key: SigningKey;
let stranger: SigningKey;
let keys: KeySet;
let restore: () => void = () => {};

beforeAll(async () => {
  key = await signingKey("key-1");
  stranger = await signingKey("key-2");
  keys = serveKeys([key]);
});
afterAll(() => keys.peer.stop());

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
  restore = useKeys({ google: keys.url, apple: keys.url });
});
afterEach(() => restore());

function postToken(
  provider: "google" | "apple",
  token: string,
  nonce: string | null = NONCE,
  client = new RealAuthClient(app),
) {
  return client.call<{ code?: string }>("/api/auth/sign-in/social", {
    provider,
    idToken: { token, ...(nonce === null ? {} : { nonce }) },
  });
}

const accounts = () =>
  db.select({ providerId: account.providerId, accountId: account.accountId }).from(account);

describe("a sign-in by a posted ID token", () => {
  it("signs a person in by an iOS Google token, its audience the iOS client", async () => {
    const answer = await postToken("google", await sign(key, await googleClaims("ios", NONCE)));
    expect(answer.status).toBe(200);
    expect(await accounts()).toEqual([{ providerId: "google", accountId: "google-sub-1" }]);
    const [row] = await db.select().from(user);
    expect(row?.email).toBe("claire@gmail.example");
    expect(row?.emailVerified).toBe(true);
  });

  it("signs a person in by an Android token, its audience the web client and azp Android's", async () => {
    const answer = await postToken("google", await sign(key, await googleClaims("android", NONCE)));
    expect(answer.status).toBe(200);
    expect(await accounts()).toEqual([{ providerId: "google", accountId: "google-sub-1" }]);
  });

  it("signs a person in by Apple's token, its address verified as Apple writes it", async () => {
    const answer = await postToken("apple", await sign(key, await appleClaims(NONCE)));
    expect(answer.status).toBe(200);
    expect(await accounts()).toEqual([{ providerId: "apple", accountId: "001234.apple-sub-1" }]);
    const [row] = await db.select().from(user);
    expect(row?.emailVerified).toBe(true);
  });

  it("finds the same account on the next sign-in by the same sub", async () => {
    const client = new RealAuthClient(app);
    expect(
      (await postToken("google", await sign(key, await googleClaims("ios", NONCE)))).status,
    ).toBe(200);
    const again = await postToken(
      "google",
      await sign(key, await googleClaims("android", NONCE)),
      NONCE,
      client,
    );
    expect(again.status).toBe(200);
    expect(await db.select().from(user)).toHaveLength(1);
    const session = await client.call<{ user: { email: string } } | null>("/api/auth/get-session");
    expect(session.json?.user.email).toBe("claire@gmail.example");
  });

  const now = () => Math.floor(Date.now() / 1000);
  const REFUSED: [
    string,
    () => Promise<{ provider: "google" | "apple"; token: string; nonce?: string }>,
  ][] = [
    [
      "another issuer",
      async () => ({
        provider: "google",
        token: await sign(
          key,
          await googleClaims("ios", NONCE, { iss: "https://accounts.example" }),
        ),
      }),
    ],
    [
      "Apple's issuer on a Google token",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE, { iss: APPLE_ISSUER })),
      }),
    ],
    [
      "an audience of another client",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE, { aud: "another-client" })),
      }),
    ],
    [
      "the Android client as the audience",
      async () => ({
        provider: "google",
        token: await sign(
          key,
          await googleClaims("ios", NONCE, {
            aud: CLIENTS.googleAndroid,
            azp: CLIENTS.googleAndroid,
          }),
        ),
      }),
    ],
    [
      "several audiences and no azp",
      async () => ({
        provider: "google",
        token: await sign(
          key,
          await googleClaims("ios", NONCE, {
            aud: [CLIENTS.googleIos, "another-client"],
            azp: undefined,
          }),
        ),
      }),
    ],
    [
      "an azp of another client",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("android", NONCE, { azp: "another-client" })),
      }),
    ],
    [
      "Apple's token addressed to another app",
      async () => ({
        provider: "apple",
        token: await sign(key, await appleClaims(NONCE, { aud: "com.example.other" })),
      }),
    ],
    [
      "an expiry past the skew",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE, { exp: now() - 120 })),
      }),
    ],
    [
      "an issue in the future",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE, { iat: now() + 300 })),
      }),
    ],
    [
      "an issue more than an hour ago",
      async () => ({
        provider: "google",
        token: await sign(
          key,
          await googleClaims("ios", NONCE, { iat: now() - 7200, exp: now() + 600 }),
        ),
      }),
    ],
    [
      "no nonce in the token",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE, { nonce: undefined })),
      }),
    ],
    [
      "another nonce",
      async () => ({
        provider: "apple",
        token: await sign(key, await appleClaims("another-nonce")),
      }),
    ],
    [
      "the raw nonce in the token, as posted",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE, { nonce: NONCE })),
      }),
    ],
    [
      "the hash posted as the nonce",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE)),
        nonce: await nonceHash(NONCE),
      }),
    ],
    [
      "no nonce posted",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE)),
        nonce: "",
      }),
    ],
    [
      "a key not in the set",
      async () => ({
        provider: "google",
        token: await sign(stranger, await googleClaims("ios", NONCE)),
      }),
    ],
    [
      "a key of the set's id, not its key",
      async () => ({
        provider: "google",
        token: await sign(stranger, await googleClaims("ios", NONCE), { kid: "key-1" }),
      }),
    ],
    [
      "no signature, alg none",
      async () => ({ provider: "google", token: unsigned(await googleClaims("ios", NONCE)) }),
    ],
    [
      "HS256 keyed by the public key",
      async () => ({ provider: "apple", token: await confused(key, await appleClaims(NONCE)) }),
    ],
    [
      "no address",
      async () => ({
        provider: "google",
        token: await sign(key, await googleClaims("ios", NONCE, { email: undefined })),
      }),
    ],
    [
      "no sub",
      async () => ({
        provider: "apple",
        token: await sign(key, await appleClaims(NONCE, { sub: undefined })),
      }),
    ],
  ];

  for (const [name, make] of REFUSED) {
    it(`refuses a token with ${name}, and signs nobody in`, async () => {
      const { provider, token, nonce } = await make();
      const answer = await postToken(provider, token, nonce === "" ? null : (nonce ?? NONCE));
      expect(answer.status).toBe(401);
      expect(await db.select().from(user)).toEqual([]);
    });
  }

  it("refuses a token past its bound before reading it", async () => {
    const answer = await postToken("google", "a".repeat(LIMITS.idTokenBytes + 1));
    expect(answer.status).toBe(400);
    expect(answer.json.code).toBe("VALIDATION_ERROR");
  });

  it("refuses a nonce past its bound", async () => {
    const answer = await postToken(
      "google",
      await sign(key, await googleClaims("ios", NONCE)),
      "n".repeat(LIMITS.nonceLength + 1),
    );
    expect(answer.status).toBe(400);
  });

  it("answers unavailable, not refused, when the keys cannot be fetched", async () => {
    const gone = startPeer(() => Response.json({ keys: [] }));
    const url = `${gone.origin}/keys`;
    await gone.stop();
    restore();
    restore = useKeys({ google: url, apple: url });
    const answer = await postToken("google", await sign(key, await googleClaims("ios", NONCE)));
    expect(answer.status).toBe(503);
    expect(answer.json.code).toBe("SERVICE_UNAVAILABLE");
    expect(await db.select().from(user)).toEqual([]);
  });

  it("answers unavailable when the key set answers an error", async () => {
    const failing = startPeer(() => Response.json({ error: "down" }, { status: 503 }));
    restore();
    restore = useKeys({ google: `${failing.origin}/keys`, apple: `${failing.origin}/keys` });
    try {
      const answer = await postToken("google", await sign(key, await googleClaims("ios", NONCE)));
      expect(answer.status).toBe(503);
      expect(answer.json.code).toBe("SERVICE_UNAVAILABLE");
    } finally {
      await failing.stop();
    }
  });

  it("keeps the keys it fetched: a second sign-in asks the set nothing", async () => {
    const counted = serveKeys([key]);
    restore();
    restore = useKeys({ google: counted.url, apple: counted.url });
    try {
      expect(
        (await postToken("google", await sign(key, await googleClaims("ios", NONCE)))).status,
      ).toBe(200);
      const fetched = counted.hits();
      expect(fetched).toBeGreaterThan(0);
      expect((await postToken("apple", await sign(key, await appleClaims(NONCE)))).status).toBe(
        200,
      );
      expect(counted.hits()).toBe(fetched);
    } finally {
      await counted.peer.stop();
    }
  });

  it("keeps the person's verified address when Google does not vouch for it", async () => {
    await db
      .insert(user)
      .values({ name: "Claire", email: "claire@gmail.example", emailVerified: true });
    const answer = await postToken(
      "google",
      await sign(key, await googleClaims("ios", NONCE, { email_verified: false })),
    );
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await accounts()).toEqual([]);
    const [row] = await db.select().from(user).where(eq(user.email, "claire@gmail.example"));
    expect(row?.name).toBe("Claire");
  });
});

describe("a sign-in by a posted ID token in a browser already signed in", () => {
  it("ends the session it replaced", async () => {
    const client = new RealAuthClient(app);
    expect((await client.signIn("first@example.test")).status).toBe(200);
    const replaced = client.cookieHeader();
    const answer = await postToken(
      "google",
      await sign(key, await googleClaims("ios", NONCE)),
      NONCE,
      client,
    );
    expect(answer.status).toBe(200);
    const me = (cookie: string) =>
      app.request("http://localhost/api/v1/me", { headers: { cookie } });
    expect((await me(client.cookieHeader())).status).toBe(200);
    expect((await me(replaced)).status).toBe(401);
  });

  it("leaves its own cookie over the cookie of a session that no longer exists", async () => {
    const first = new RealAuthClient(app);
    expect((await first.signIn("first@example.test")).status).toBe(200);
    const browser = new RealAuthClient(app);
    browser.headers.cookie = first.cookieHeader();
    expect((await first.call("/api/auth/sign-out", {})).status).toBe(200);
    const answer = await postToken(
      "google",
      await sign(key, await googleClaims("ios", NONCE)),
      NONCE,
      browser,
    );
    expect(answer.status).toBe(200);
    const me = await app.request("http://localhost/api/v1/me", {
      headers: { cookie: browser.cookieHeader() },
    });
    expect(me.status).toBe(200);
  });
});
