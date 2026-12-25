import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { startPeer } from "@app/testing/peer";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { exportPKCS8, exportSPKI, generateKeyPair, importSPKI, jwtVerify } from "jose";
import { env } from "../../../../src/config/env";
import { account, user } from "../../../../src/db/schema";
import { BETTER_AUTH_MODELS } from "../../../../src/db/schema/auth";
import { idTokenSignIn } from "../../../../src/modules/auth/providers";
import type { HonoEnv } from "../../../../src/types";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient } from "../../../helpers/real-auth";

/**
 * Sign in with Apple on the web, our `idTokenSignIn()` provider (decision 0021), against a
 * stand-in token endpoint that checks the client secret as Apple does: an ES256 JWT of the team,
 * signed by the key it names. `.env.test` names no Apple web client, hence an instance of its own.
 */
const BASE = "http://localhost:3000";
const keys = await generateKeyPair("ES256", { extractable: true });
const CLIENT = {
  clientId: "com.example.web",
  teamId: "TEAM123456",
  keyId: "KEY1234567",
  privateKey: await exportPKCS8(keys.privateKey),
};
const publicKey = await importSPKI(await exportSPKI(keys.publicKey), "ES256");

/** What the stand-in's next ID token says, and the PKCE challenges it was shown. */
let claims: Record<string, unknown> = {};
const challenges = new Map<string, string>();

function idToken(payload: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256", kid: "k" })}.${part(payload)}.signature`;
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

async function signedByTheTeam(secret: string): Promise<boolean> {
  try {
    const { protectedHeader } = await jwtVerify(secret, publicKey, {
      issuer: CLIENT.teamId,
      subject: CLIENT.clientId,
      audience: "https://appleid.apple.com",
      algorithms: ["ES256"],
    });
    return protectedHeader.kid === CLIENT.keyId;
  } catch {
    return false;
  }
}

const apple = startPeer(async (request) => {
  const form = new URLSearchParams(await request.text());
  const challenge = challenges.get(form.get("code") ?? "");
  challenges.delete(form.get("code") ?? "");
  if (
    !challenge ||
    challenge !== (await s256(form.get("code_verifier") ?? "")) ||
    form.get("client_id") !== CLIENT.clientId ||
    !(await signedByTheTeam(form.get("client_secret") ?? ""))
  ) {
    return Response.json({ error: "invalid_client" }, { status: 400 });
  }
  const now = Math.floor(Date.now() / 1000);
  return Response.json({
    access_token: "access-1",
    expires_in: 3600,
    token_type: "Bearer",
    id_token: idToken({
      iss: "https://appleid.apple.com",
      aud: CLIENT.clientId,
      iat: now,
      exp: now + 600,
      ...claims,
    }),
  });
});

afterAll(() => apple.stop());

const instance = betterAuth({
  baseURL: BASE,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema: BETTER_AUTH_MODELS }),
  advanced: { database: { generateId: "uuid" } },
  plugins: [
    idTokenSignIn({
      google: { web: null, native: null },
      apple: { web: { ...CLIENT, tokenUrl: `${apple.origin}/token` }, native: null },
      github: null,
    }),
  ],
});
const app = new Hono<HonoEnv>().all("/api/auth/*", (c) => instance.handler(c.req.raw));

/**
 * The redirect dance as Apple runs it: the answer posted as a form from Apple's origin, which
 * Better Auth turns into a GET of the callback. Answers where that GET redirects.
 */
async function signInWithApple(
  browser: RealAuthClient,
  posted: Record<string, string> = {},
): Promise<URL> {
  const started = await browser.call<{ url: string }>("/api/auth/sign-in/social", {
    provider: "apple",
    callbackURL: "/dashboard",
    errorCallbackURL: "/login",
  });
  expect(started.status).toBe(200);
  const authorization = new URL(started.json.url);
  expect(`${authorization.origin}${authorization.pathname}`).toBe(
    "https://appleid.apple.com/auth/authorize",
  );
  expect(authorization.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/callback/apple`);
  expect(authorization.searchParams.get("client_id")).toBe(CLIENT.clientId);
  expect(authorization.searchParams.get("response_type")).toBe("code");
  expect(authorization.searchParams.get("response_mode")).toBe("form_post");
  expect(authorization.searchParams.get("scope")?.split(" ").sort()).toEqual(["email", "name"]);
  const code = crypto.randomUUID();
  challenges.set(code, authorization.searchParams.get("code_challenge") ?? "");
  const form = new URLSearchParams({
    code,
    state: authorization.searchParams.get("state") ?? "",
    ...posted,
  });
  const post = await browser.send("/api/auth/callback/apple", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: "https://appleid.apple.com",
    },
    body: form.toString(),
  });
  expect(post.status).toBe(302);
  const get = new URL(post.headers.get("location") ?? "", BASE);
  expect(get.pathname).toBe("/api/auth/callback/apple");
  const back = await browser.send(`${get.pathname}${get.search}`);
  expect(back.status).toBe(302);
  return new URL(back.headers.get("location") ?? "", BASE);
}

const accountsOf = (email: string) =>
  db
    .select({ providerId: account.providerId, accountId: account.accountId })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(eq(user.email, email));

const FIRST_AUTHORIZATION = {
  user: JSON.stringify({ name: { firstName: "Claire", lastName: "Martin" } }),
};

describe("Sign in with Apple on the web", () => {
  beforeEach(async () => {
    await resetDb();
    challenges.clear();
    claims = { sub: "apple-sub-1", email: "claire@privaterelay.example", email_verified: "true" };
  });

  it("signs a new person up with the name Apple posts once, keyed on Apple's sub", async () => {
    const browser = new RealAuthClient(app as never);
    const landed = await signInWithApple(browser, FIRST_AUTHORIZATION);
    expect(landed.pathname).toBe("/dashboard");
    expect(await accountsOf("claire@privaterelay.example")).toEqual([
      { providerId: "apple", accountId: "apple-sub-1" },
    ]);
    const [row] = await db.select().from(user).where(eq(user.email, "claire@privaterelay.example"));
    expect({ name: row?.name, emailVerified: row?.emailVerified }).toEqual({
      name: "Claire Martin",
      emailVerified: true,
    });
    const session = await browser.call<{ user: { email: string } } | null>("/api/auth/get-session");
    expect(session.json?.user.email).toBe("claire@privaterelay.example");
  });

  it("finds the same account on the next sign-in, which posts no name, and keeps the name", async () => {
    await signInWithApple(new RealAuthClient(app as never), FIRST_AUTHORIZATION);
    const landed = await signInWithApple(new RealAuthClient(app as never));
    expect(landed.pathname).toBe("/dashboard");
    const rows = await db.select().from(user);
    expect(rows.map((row) => row.name)).toEqual(["Claire Martin"]);
    expect(await db.select().from(account)).toHaveLength(1);
  });

  it("links to an existing account only when Apple vouches for the address", async () => {
    await db.insert(user).values({
      name: "Claire",
      email: "claire@privaterelay.example",
      emailVerified: true,
    });

    claims = { ...claims, email_verified: "false" };
    const refused = await signInWithApple(new RealAuthClient(app as never));
    expect(refused.pathname).toBe("/login");
    expect(refused.searchParams.get("error")).toBe("account_not_linked");
    expect(await accountsOf("claire@privaterelay.example")).toEqual([]);

    claims = { ...claims, email_verified: true };
    const linked = await signInWithApple(new RealAuthClient(app as never));
    expect(linked.pathname).toBe("/dashboard");
    expect(await accountsOf("claire@privaterelay.example")).toEqual([
      { providerId: "apple", accountId: "apple-sub-1" },
    ]);
  });

  it("signs nobody in when the ID token is another client's", async () => {
    claims = { ...claims, aud: "com.example.other" };
    const refused = await signInWithApple(new RealAuthClient(app as never));
    expect(refused.pathname).toBe("/login");
    expect(await db.select().from(user)).toEqual([]);
  });

  it("refuses an ID token posted directly while no native client is configured", async () => {
    const answer = await new RealAuthClient(app as never).call("/api/auth/sign-in/social", {
      provider: "apple",
      idToken: { token: idToken({ ...claims, iss: "https://appleid.apple.com" }) },
    });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await db.select().from(user)).toEqual([]);
  });
});
