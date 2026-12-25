import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { LIMITS, SESSION_REFRESH_HEADER } from "@app/types";
import { eq, sql } from "drizzle-orm";
import { env } from "../../../../src/config/env";
import { devices, session, user } from "../../../../src/db/schema";
import { clearTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import { RealAuthClient } from "../../../helpers/real-auth";
import { createTestApp } from "../../../helpers/test-app";

const app = createTestApp();

const DAY_MS = 24 * 60 * 60 * 1000;

/** Past `session.updateAge` (a day), so the next browser read renews the session. */
async function signedInTwoDaysAgo(email = "person@example.test") {
  const client = new RealAuthClient(app);
  expect((await client.signIn(email)).status).toBe(200);
  const [account] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  const expiresAt = new Date(Date.now() + 5 * DAY_MS);
  await db
    .update(session)
    .set({ expiresAt, updatedAt: new Date(Date.now() - 2 * DAY_MS) })
    .where(eq(session.userId, account?.id ?? ""));
  return { client, expiresAt, userId: account?.id ?? "" };
}

async function expiryOf(userId: string): Promise<Date | undefined> {
  const [row] = await db
    .select({ expiresAt: session.expiresAt })
    .from(session)
    .where(eq(session.userId, userId));
  return row?.expiresAt;
}

function renewsCookie(headers: Headers): boolean {
  return headers
    .getSetCookie()
    .some((cookie) => cookie.includes("session_token=") && !/max-age=0/i.test(cookie));
}

/** The reads a page render makes on the server, and those the browser makes itself. */
const PATHS = [
  "/api/auth/get-session",
  "/api/auth/organization/list",
  "/api/auth/organization/get-full-organization",
  "/api/v1/me",
];

describe("the rolling session refresh", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  for (const path of PATHS) {
    it(`renews the session and its cookie on a read from the browser (${path})`, async () => {
      const { client, expiresAt, userId } = await signedInTwoDaysAgo();
      const read = await client.call(path);
      expect(read.status).toBe(200);
      expect(renewsCookie(read.headers)).toBe(true);
      // Seven days from now, not the five that were left.
      expect((await expiryOf(userId))?.getTime()).toBeGreaterThan(expiresAt.getTime() + DAY_MS);
    });

    it(`leaves the session alone on a read the web server makes for a page (${path})`, async () => {
      // A server render cannot hand the browser a renewed cookie, so the row must not move either.
      const { client, expiresAt, userId } = await signedInTwoDaysAgo();
      const read = await client.call(path, undefined, { [SESSION_REFRESH_HEADER]: "off" });
      expect(read.status).toBe(200);
      expect(renewsCookie(read.headers)).toBe(false);
      expect((await expiryOf(userId))?.getTime()).toBe(expiresAt.getTime());
    });
  }
});

/** Renewal alone would keep a session used every few days alive for ever. */
describe("the absolute session lifetime", () => {
  const SIGNED_IN = new Date("2026-03-02T09:00:00Z");
  const at = (days: number) => new Date(SIGNED_IN.getTime() + days * DAY_MS);

  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });
  afterEach(() => setSystemTime());

  /** Signed in at `SIGNED_IN`, then back every six days, each visit renewing the session. */
  async function keptInUseFor29Days(): Promise<{ client: RealAuthClient; userId: string }> {
    setSystemTime(SIGNED_IN);
    const client = new RealAuthClient(app);
    expect((await client.signIn("person@example.test")).status).toBe(200);
    for (const day of [6, 12, 18, 24, 29]) {
      setSystemTime(at(day));
      const read = await client.call("/api/v1/me");
      expect(read.status).toBe(200);
      expect(renewsCookie(read.headers)).toBe(true);
    }
    const [account] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, "person@example.test"));
    return { client, userId: account?.id ?? "" };
  }

  const sessionsOf = (userId: string) =>
    db.select({ id: session.id }).from(session).where(eq(session.userId, userId));

  it("ends a session renewed for longer than the lifetime, on the API", async () => {
    const { client, userId } = await keptInUseFor29Days();
    // Still within seven days of the last renewal: only the lifetime ends it.
    setSystemTime(at(31));
    const refused = await client.call("/api/v1/me");
    expect(refused.status).toBe(401);
    expect(await sessionsOf(userId)).toEqual([]);
  });

  it("ends a session renewed for longer than the lifetime, on Better Auth's own endpoints", async () => {
    const { client, userId } = await keptInUseFor29Days();
    setSystemTime(at(31));
    const refused = await client.call<{ message: string; code: string }>(
      "/api/auth/organization/list",
    );
    expect(refused.status).toBe(401);
    expect(refused.json).toMatchObject({ message: "Session expired", code: "UNAUTHORIZED" });
    expect(await sessionsOf(userId)).toEqual([]);
  });
});

describe("the ban and the impersonation bound on /api/auth/*", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("refuses a suspended account on Better Auth's own endpoints", async () => {
    // Set on the row: the plugin's ban deletes the sessions, and this tests one that survives.
    const client = new RealAuthClient(app);
    await client.signIn("person@example.test");
    await db.update(user).set({ banned: true }).where(eq(user.email, "person@example.test"));

    const refused = await client.call<{ message: string; code: string }>(
      "/api/auth/organization/list",
    );
    expect(refused.status).toBe(403);
    expect(refused.json).toMatchObject({ message: "Account suspended", code: "ACCOUNT_BANNED" });

    // The control: a ban whose expiry has passed is over.
    await db
      .update(user)
      .set({ banExpires: new Date(Date.now() - 60_000) })
      .where(eq(user.email, "person@example.test"));
    expect((await client.call("/api/auth/organization/list")).status).toBe(200);
  });

  it("ends an impersonation after the bound on Better Auth's own endpoints", async () => {
    const person = new RealAuthClient(app);
    await person.signIn("person@example.test");
    const [target] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, "person@example.test"));

    // `ADMIN_EMAILS` in `apps/api/.env.test`.
    const operator = new RealAuthClient(app);
    await operator.signIn("operator@example.test");
    const started = await operator.call("/api/auth/admin/impersonate-user", { userId: target?.id });
    expect(started.status).toBe(200);
    expect((await operator.call("/api/auth/organization/list")).status).toBe(200);

    await db
      .update(session)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(session.userId, target?.id ?? ""));
    const refused = await operator.call<{ message: string; code: string }>(
      "/api/auth/organization/list",
    );
    expect(refused.status).toBe(401);
    expect(refused.json).toMatchObject({
      message: "Impersonation session expired",
      code: "UNAUTHORIZED",
    });
  });
});

describe("a session cookie of another app on the same domain", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  it("names this app's session cookie after the product", async () => {
    const client = new RealAuthClient(app);
    expect((await client.signIn("person@example.test")).status).toBe(200);
    expect(client.cookieHeader()).toContain(`${env.sessionCookieName}=`);
    expect(client.cookieHeader()).not.toContain("better-auth.");
  });

  it("leaves this app's session found when the browser sends another Better Auth app's first", async () => {
    // Another app of the parent domain sets the default cookie name, sent before this one's.
    const client = new RealAuthClient(app);
    expect((await client.signIn("person@example.test")).status).toBe(200);
    const response = await app.request("http://localhost/api/v1/me", {
      headers: {
        cookie: `better-auth.session_token=other-app.signature; ${client.cookieHeader()}`,
      },
    });
    expect(response.status).toBe(200);
  });
});

describe("a session ended", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
  });

  const meWith = (cookie: string) =>
    app.request("http://localhost/api/v1/me", { headers: { cookie } });

  it("is refused once signed out, whoever kept its cookie", async () => {
    const client = new RealAuthClient(app);
    expect((await client.signIn("person@example.test")).status).toBe(200);
    const kept = client.cookieHeader();
    expect((await meWith(kept)).status).toBe(200);
    expect((await client.call("/api/auth/sign-out", {})).status).toBe(200);
    expect((await meWith(kept)).status).toBe(401);
  });

  it("is refused once another sign-in replaced it in the same browser", async () => {
    const client = new RealAuthClient(app);
    expect((await client.signIn("first@example.test")).status).toBe(200);
    const replaced = client.cookieHeader();
    expect((await client.signIn("second@example.test")).status).toBe(200);
    expect(client.cookieHeader()).not.toBe(replaced);
    expect((await meWith(client.cookieHeader())).status).toBe(200);
    expect((await meWith(replaced)).status).toBe(401);
  });

  it("keeps the replaced session's device while the session could not be deleted", async () => {
    const client = new RealAuthClient(app);
    expect((await client.signIn("first@example.test")).status).toBe(200);
    const [first] = await db.select({ id: session.id, userId: session.userId }).from(session);
    await db.insert(devices).values({
      userId: first?.userId ?? "",
      installationId: crypto.randomUUID(),
      sessionId: first?.id ?? "",
      fid: "fid-of-the-first-session",
      platform: "web",
    });
    await db.execute(
      sql.raw(
        "create function refuse_session_delete() returns trigger language plpgsql as 'begin raise exception ''refused''; end'",
      ),
    );
    await db.execute(
      sql.raw(
        "create trigger refuse_session_delete before delete on session for each row execute function refuse_session_delete()",
      ),
    );
    try {
      expect((await client.signIn("second@example.test")).status).toBe(200);
    } finally {
      await db.execute(sql.raw("drop trigger refuse_session_delete on session"));
      await db.execute(sql.raw("drop function refuse_session_delete()"));
    }
    // Still valid, so still pushed to: the device goes with the session, never before.
    expect(await db.select({ id: devices.id }).from(devices)).toHaveLength(1);
  });

  /** Each way a browser keeps the validly signed cookie of a session the database no longer serves. */
  const ENDINGS: [string, (kept: RealAuthClient) => Promise<unknown>][] = [
    ["signed out elsewhere", (kept) => kept.call("/api/auth/sign-out", {})],
    ["expired", () => db.update(session).set({ expiresAt: new Date(Date.now() - DAY_MS) })],
    [
      "past its lifetime",
      () =>
        db
          .update(session)
          .set({ createdAt: new Date(Date.now() - (LIMITS.sessionMaxDays + 1) * DAY_MS) }),
    ],
  ];
  for (const [ending, end] of ENDINGS) {
    it(`signs in again over the cookie of a session ${ending}`, async () => {
      const first = new RealAuthClient(app);
      expect((await first.signIn("person@example.test")).status).toBe(200);
      const browser = new RealAuthClient(app);
      browser.headers.cookie = first.cookieHeader();
      await end(first);

      const signedIn = await browser.signIn("person@example.test");
      expect(signedIn.status).toBe(200);
      expect(renewsCookie(signedIn.headers)).toBe(true);
      expect((await meWith(browser.cookieHeader())).status).toBe(200);
    });
  }

  it("stays valid on another device when the same person signs in again", async () => {
    // Each device holds its own token and sends only its own.
    const laptop = new RealAuthClient(app);
    expect((await laptop.signIn("person@example.test")).status).toBe(200);
    const phone = new RealAuthClient(app);
    expect((await phone.signIn("person@example.test")).status).toBe(200);
    expect((await meWith(laptop.cookieHeader())).status).toBe(200);
  });
});
