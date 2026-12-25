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
import type { HonoEnv } from "../../../../src/types";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient } from "../../../helpers/real-auth";

/**
 * GitHub sign-in on the web, our `idTokenSignIn()` provider (decision 0021), against a stand-in
 * of GitHub's token endpoint and API. `.env.test` names no GitHub app, hence an instance of its own.
 */
const CLIENT = { clientId: "Iv1.client", clientSecret: "secret-1" };
const BASE = "http://localhost:3000";
const TOKEN = "gho_access-1";

interface Email {
  email: string;
  primary: boolean;
  verified: boolean;
}

/** What the stand-in's API answers for the account, and the PKCE challenges it was shown. */
let profile: Record<string, unknown> = {};
let emails: Email[] = [];
const challenges = new Map<string, string>();

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

const github = startPeer(async (request) => {
  const path = new URL(request.url).pathname;
  if (path === "/login/oauth/access_token") {
    const form = new URLSearchParams(await request.text());
    const challenge = challenges.get(form.get("code") ?? "");
    challenges.delete(form.get("code") ?? "");
    if (
      !challenge ||
      challenge !== (await s256(form.get("code_verifier") ?? "")) ||
      form.get("client_secret") !== CLIENT.clientSecret
    ) {
      // GitHub answers a refused code 200.
      return Response.json({ error: "bad_verification_code" });
    }
    return Response.json({
      access_token: TOKEN,
      token_type: "bearer",
      scope: "read:user,user:email",
    });
  }
  if (
    request.headers.get("authorization") !== `Bearer ${TOKEN}` ||
    !request.headers.get("user-agent")
  )
    return Response.json({ message: "Requires authentication" }, { status: 401 });
  if (path === "/user") return Response.json(profile);
  if (path === "/user/emails") return Response.json(emails);
  return new Response(null, { status: 404 });
});

afterAll(() => github.stop());

const instance = betterAuth({
  baseURL: BASE,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema: BETTER_AUTH_MODELS }),
  advanced: { database: { generateId: "uuid" } },
  plugins: [
    idTokenSignIn({
      google: { web: null, native: null },
      apple: { web: null, native: null },
      github: {
        ...CLIENT,
        tokenUrl: `${github.origin}/login/oauth/access_token`,
        apiUrl: github.origin,
      },
    }),
  ],
});
const app = new Hono<HonoEnv>().all("/api/auth/*", (c) => instance.handler(c.req.raw));

async function signInWithGitHub(browser: RealAuthClient, code = crypto.randomUUID()): Promise<URL> {
  const started = await browser.call<{ url: string }>("/api/auth/sign-in/social", {
    provider: "github",
    callbackURL: "/dashboard",
    errorCallbackURL: "/login",
  });
  expect(started.status).toBe(200);
  const authorization = new URL(started.json.url);
  expect(`${authorization.origin}${authorization.pathname}`).toBe(
    "https://github.com/login/oauth/authorize",
  );
  expect(authorization.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/callback/github`);
  expect(authorization.searchParams.get("client_id")).toBe(CLIENT.clientId);
  expect(authorization.searchParams.get("scope")?.split(" ").sort()).toEqual([
    "read:user",
    "user:email",
  ]);
  challenges.set(code, authorization.searchParams.get("code_challenge") ?? "");
  const back = await browser.send(
    `/api/auth/callback/github?code=${code}&state=${authorization.searchParams.get("state")}`,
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

describe("GitHub sign-in", () => {
  beforeEach(async () => {
    await resetDb();
    challenges.clear();
    profile = { id: 4242, login: "claire", name: "Claire Martin", email: "public@claire.example" };
    emails = [
      { email: "public@claire.example", primary: false, verified: true },
      { email: "Claire@Work.example", primary: true, verified: true },
    ];
  });

  it("signs a new person up with the verified primary address, keyed on the account's id", async () => {
    const browser = new RealAuthClient(app as never);
    const landed = await signInWithGitHub(browser);
    expect(landed.pathname).toBe("/dashboard");
    expect(await accountsOf("claire@work.example")).toEqual([
      { providerId: "github", accountId: "4242" },
    ]);
    const [row] = await db.select().from(user).where(eq(user.email, "claire@work.example"));
    expect({ name: row?.name, emailVerified: row?.emailVerified }).toEqual({
      name: "Claire Martin",
      emailVerified: true,
    });
    const session = await browser.call<{ user: { email: string } } | null>("/api/auth/get-session");
    expect(session.json?.user.email).toBe("claire@work.example");
  });

  it("keeps a name and an avatar past their bounds bounded: the name cut, the avatar dropped", async () => {
    const name = "Claire ".repeat(43).slice(0, 300);
    profile = {
      ...profile,
      name,
      avatar_url: `https://avatars.githubusercontent.com/u/${"4".repeat(8000)}`,
    };
    await signInWithGitHub(new RealAuthClient(app as never));
    const [row] = await db.select().from(user).where(eq(user.email, "claire@work.example"));
    expect({ name: row?.name, image: row?.image }).toEqual({
      name: name.slice(0, LIMITS.personName),
      image: null,
    });
  });

  it("names a person without a name by their login, and finds them again after a rename", async () => {
    profile = { ...profile, name: null };
    await signInWithGitHub(new RealAuthClient(app as never));
    profile = { ...profile, login: "claire-renamed" };
    const landed = await signInWithGitHub(new RealAuthClient(app as never));
    expect(landed.pathname).toBe("/dashboard");
    expect((await db.select().from(user)).map((row) => row.name)).toEqual(["claire"]);
    expect(await db.select().from(account)).toHaveLength(1);
  });

  it("signs nobody in whose primary address GitHub has not verified", async () => {
    emails = [
      { email: "public@claire.example", primary: false, verified: true },
      { email: "claire@work.example", primary: true, verified: false },
    ];
    const refused = await signInWithGitHub(new RealAuthClient(app as never));
    expect(refused.pathname).toBe("/login");
    expect(await db.select().from(user)).toEqual([]);
  });

  it("links to an existing account of that address only when that account's address is proven", async () => {
    await db.insert(user).values({
      name: "Squatter",
      email: "claire@work.example",
      emailVerified: false,
    });
    const refused = await signInWithGitHub(new RealAuthClient(app as never));
    expect(refused.searchParams.get("error")).toBe("account_not_linked");
    expect(await accountsOf("claire@work.example")).toEqual([]);

    await db.update(user).set({ emailVerified: true }).where(eq(user.email, "claire@work.example"));
    const linked = await signInWithGitHub(new RealAuthClient(app as never));
    expect(linked.pathname).toBe("/dashboard");
    expect(await accountsOf("claire@work.example")).toEqual([
      { providerId: "github", accountId: "4242" },
    ]);
  });

  it("signs nobody in when GitHub refuses the code", async () => {
    const browser = new RealAuthClient(app as never);
    const started = await browser.call<{ url: string }>("/api/auth/sign-in/social", {
      provider: "github",
      callbackURL: "/dashboard",
      errorCallbackURL: "/login",
    });
    const state = new URL(started.json.url).searchParams.get("state");
    const refused = await browser.send(`/api/auth/callback/github?code=forged&state=${state}`);
    expect(new URL(refused.headers.get("location") ?? "", BASE).searchParams.get("error")).toBe(
      "invalid_code",
    );
    expect(await db.select().from(user)).toEqual([]);
  });
});
