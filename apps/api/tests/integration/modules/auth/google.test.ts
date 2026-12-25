import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { startPeer } from "@app/testing/peer";
import { LIMITS } from "@app/types";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { env } from "../../../../src/config/env";
import { account, user } from "../../../../src/db/schema";
import { BETTER_AUTH_MODELS } from "../../../../src/db/schema/auth";
import { idTokenSignIn } from "../../../../src/modules/auth/providers";
import {
  type ReadSession,
  replacedSessionPlugin,
} from "../../../../src/modules/auth/request-events";
import type { HonoEnv } from "../../../../src/types";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient } from "../../../helpers/real-auth";

/**
 * Google sign-in on the web, our `idTokenSignIn()` provider (decision 0021),
 * against a stand-in token endpoint. It needs its own instance because
 * `.env.test` names no Google client.
 */
const CLIENT = { clientId: "client-1.apps.googleusercontent.com", clientSecret: "secret-1" };
const BASE = "http://localhost:3000";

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

// A code is good once, for the verifier of its challenge (RFC 7636).
const google = startPeer(async (request) => {
  const form = new URLSearchParams(await request.text());
  const challenge = challenges.get(form.get("code") ?? "");
  challenges.delete(form.get("code") ?? "");
  const verifier = form.get("code_verifier") ?? "";
  if (
    !challenge ||
    challenge !== (await s256(verifier)) ||
    form.get("client_secret") !== CLIENT.clientSecret
  ) {
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  }
  const now = Math.floor(Date.now() / 1000);
  return Response.json({
    access_token: "access-1",
    expires_in: 3599,
    token_type: "Bearer",
    scope: "openid email profile",
    id_token: idToken({
      iss: "https://accounts.google.com",
      aud: CLIENT.clientId,
      iat: now,
      exp: now + 3600,
      ...claims,
    }),
  });
});

afterAll(() => google.stop());

/** Annotated, so the instance its plugin reads keeps its inferred type. */
const readSession: ReadSession = (headers) =>
  instance.api.getSession({ headers, query: { disableRefresh: true } });

const instance = betterAuth({
  baseURL: BASE,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema: BETTER_AUTH_MODELS }),
  advanced: { database: { generateId: "uuid" } },
  plugins: [
    idTokenSignIn({
      google: { web: { ...CLIENT, tokenUrl: `${google.origin}/token` }, native: null },
      apple: { web: null, native: null },
      github: null,
    }),
    // Last, as `modules/auth/config.ts` mounts it.
    replacedSessionPlugin(readSession),
  ],
});
const app = new Hono<HonoEnv>().all("/api/auth/*", (c) => instance.handler(c.req.raw));

/** Runs the whole redirect dance and answers the callback's redirect. */
async function signInWithGoogle(browser: RealAuthClient): Promise<URL> {
  const started = await browser.call<{ url: string }>("/api/auth/sign-in/social", {
    provider: "google",
    callbackURL: "/dashboard",
    errorCallbackURL: "/login",
  });
  expect(started.status).toBe(200);
  const authorization = new URL(started.json.url);
  expect(`${authorization.origin}${authorization.pathname}`).toBe(
    "https://accounts.google.com/o/oauth2/v2/auth",
  );
  expect(authorization.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/callback/google`);
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorization.searchParams.get("client_id")).toBe(CLIENT.clientId);
  expect(authorization.searchParams.get("response_type")).toBe("code");
  expect(authorization.searchParams.get("scope")?.split(" ").sort()).toEqual([
    "email",
    "openid",
    "profile",
  ]);
  const code = crypto.randomUUID();
  challenges.set(code, authorization.searchParams.get("code_challenge") ?? "");
  const back = await browser.send(
    `/api/auth/callback/google?code=${code}&state=${authorization.searchParams.get("state")}`,
  );
  expect(back.status).toBe(302);
  return new URL(back.headers.get("location") ?? "", BASE);
}

const accountsOf = (email: string) =>
  db
    .select({ providerId: account.providerId, accountId: account.accountId })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(eq(user.email, email));

describe("Google sign-in", () => {
  beforeEach(async () => {
    await resetDb();
    challenges.clear();
    claims = { sub: "google-sub-1", email: "claire@gmail.example", email_verified: true };
  });

  it("signs a new person up, their account keyed on Google's sub", async () => {
    const browser = new RealAuthClient(app as never);
    const landed = await signInWithGoogle(browser);
    expect(landed.pathname).toBe("/dashboard");
    expect(await accountsOf("claire@gmail.example")).toEqual([
      { providerId: "google", accountId: "google-sub-1" },
    ]);
    const [row] = await db.select().from(user).where(eq(user.email, "claire@gmail.example"));
    expect(row?.emailVerified).toBe(true);
    // Signed in: the session is readable with the cookie the callback set.
    const session = await browser.call<{ user: { email: string } } | null>("/api/auth/get-session");
    expect(session.json?.user.email).toBe("claire@gmail.example");
  });

  it("keeps a name and a picture past their bounds bounded: the name cut, the picture dropped", async () => {
    const picture = `https://lh3.googleusercontent.com/a/${"x".repeat(8000)}`;
    claims = { ...claims, name: "Claire ".repeat(43).slice(0, 300), picture };
    await signInWithGoogle(new RealAuthClient(app as never));
    const [row] = await db.select().from(user).where(eq(user.email, "claire@gmail.example"));
    expect({ name: row?.name, image: row?.image }).toEqual({
      name: "Claire ".repeat(43).slice(0, LIMITS.personName),
      image: null,
    });
    // A picture within the bound is kept as Google gives it.
    await resetDb();
    claims = { ...claims, name: "Claire", picture: "https://lh3.googleusercontent.com/a/claire" };
    await signInWithGoogle(new RealAuthClient(app as never));
    const [kept] = await db.select().from(user).where(eq(user.email, "claire@gmail.example"));
    expect(kept?.image).toBe("https://lh3.googleusercontent.com/a/claire");
  });

  it("finds the same account again on the next sign-in", async () => {
    await signInWithGoogle(new RealAuthClient(app as never));
    // Google may change the name or the address; the sub is the identity.
    claims = { ...claims, email: "claire@gmail.example", name: "Claire M." };
    const landed = await signInWithGoogle(new RealAuthClient(app as never));
    expect(landed.pathname).toBe("/dashboard");
    expect(await db.select().from(user)).toHaveLength(1);
    expect(await db.select().from(account)).toHaveLength(1);
  });

  it("links to an existing account only when Google vouches for the address", async () => {
    // An account made with a code, its address proven.
    await db.insert(user).values({
      name: "Claire",
      email: "claire@gmail.example",
      emailVerified: true,
    });

    claims = { ...claims, email_verified: false };
    const refused = await signInWithGoogle(new RealAuthClient(app as never));
    expect(refused.pathname).toBe("/login");
    expect(refused.searchParams.get("error")).toBe("account_not_linked");
    expect(await accountsOf("claire@gmail.example")).toEqual([]);

    claims = { ...claims, email_verified: true };
    const linked = await signInWithGoogle(new RealAuthClient(app as never));
    expect(linked.pathname).toBe("/dashboard");
    expect(await accountsOf("claire@gmail.example")).toEqual([
      { providerId: "google", accountId: "google-sub-1" },
    ]);
  });

  it("links to no account whose own address is unproven", async () => {
    // `requireLocalEmailVerified`: an unproven local account must not let
    // Google's owner of the address in.
    await db.insert(user).values({
      name: "Squatter",
      email: "claire@gmail.example",
      emailVerified: false,
    });
    const refused = await signInWithGoogle(new RealAuthClient(app as never));
    expect(refused.searchParams.get("error")).toBe("account_not_linked");
    expect(await accountsOf("claire@gmail.example")).toEqual([]);
  });

  it("signs nobody in when the code is refused, or the ID token is another client's", async () => {
    const browser = new RealAuthClient(app as never);
    const started = await browser.call<{ url: string }>("/api/auth/sign-in/social", {
      provider: "google",
      callbackURL: "/dashboard",
      errorCallbackURL: "/login",
    });
    const state = new URL(started.json.url).searchParams.get("state");
    // A code Google never issued for this authorization: no challenge known.
    const refused = await browser.send(`/api/auth/callback/google?code=forged&state=${state}`);
    expect(new URL(refused.headers.get("location") ?? "", BASE).searchParams.get("error")).toBe(
      "invalid_code",
    );

    claims = { ...claims, aud: "another-client" };
    const foreign = await signInWithGoogle(new RealAuthClient(app as never));
    expect(foreign.pathname).toBe("/login");
    expect(await db.select().from(user)).toEqual([]);
  });

  it("refuses an ID token posted directly while no native client is configured", async () => {
    // The web's provider checks no posted token. The phones' check is in `id-tokens.test.ts`.
    const answer = await new RealAuthClient(app as never).call("/api/auth/sign-in/social", {
      provider: "google",
      idToken: { token: idToken({ ...claims, iss: "https://accounts.google.com" }) },
    });
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await db.select().from(user)).toEqual([]);
  });

  it("ends the session a sign-in by Google's callback replaced in the same browser", async () => {
    const browser = new RealAuthClient(app as never);
    await signInWithGoogle(browser);
    const replaced = browser.cookieHeader();
    claims = { sub: "google-sub-2", email: "other@gmail.example", email_verified: true };
    await signInWithGoogle(browser);
    const read = (cookie: string) =>
      app.request("http://localhost:3000/api/auth/get-session", { headers: { cookie } });
    expect((await (await read(browser.cookieHeader())).json())?.user?.email).toBe(
      "other@gmail.example",
    );
    expect(await (await read(replaced)).json()).toBeNull();
  });
});
