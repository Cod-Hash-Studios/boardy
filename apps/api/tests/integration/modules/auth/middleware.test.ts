import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { env } from "../../../../src/config/env";
import { session as sessionTable, throttle, user as userTable } from "../../../../src/db/schema";
import { auth } from "../../../../src/modules/auth/middleware";
import { expectError, expectFail } from "../../../helpers/assertions";
import { clearTestUser, setTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb, simulateDbOutage } from "../../../helpers/db";
import { createTestSession, insertTestUser } from "../../../helpers/factories";
import { RealAuthClient } from "../../../helpers/real-auth";
import { GET, POST, withAuth } from "../../../helpers/request";
import { createTestApp } from "../../../helpers/test-app";

const app = createTestApp();

/**
 * A route of no module, so removing the example module keeps these tests.
 * It is mounted on `createTestApp()` so the request crosses the global
 * middleware and the error handler that writes the envelope.
 */
app.post("/api/v1/probe", auth, (c) => c.json({ data: null }, 201));
app.get("/api/v1/probe", auth, (c) => c.json({ data: null }));

/**
 * The ban is the middleware's check. The other refusals are the auth
 * double's, so these tests also fail if the double grows more permissive
 * than Better Auth.
 */
describe("the authentication boundary", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    simulateDbOutage(false);
  });

  // The flag is module-level and every file shares one process, so clear it
  // on the way out too.
  afterEach(() => simulateDbOutage(false));

  it("refuses a banned account", async () => {
    const user = await insertTestUser({ banned: true, banReason: "abuse" });
    await setTestUser(user, createTestSession(user.id));
    const { status, json } = await GET(app, "/api/v1/me", withAuth());
    expect(status).toBe(403);
    expectFail(json, "ACCOUNT_BANNED");
  });

  it("refuses a ban whose expiry is still in the future", async () => {
    const user = await insertTestUser({ banned: true, banExpires: new Date(Date.now() + 60_000) });
    await setTestUser(user, createTestSession(user.id));
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(403);
  });

  it("admits an account whose ban has expired", async () => {
    // The control: refusing every `banned: true` would pass the two above.
    const user = await insertTestUser({ banned: true, banExpires: new Date(Date.now() - 60_000) });
    await setTestUser(user, createTestSession(user.id));
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(200);
  });

  it("refuses a session past its expiry", async () => {
    const user = await insertTestUser();
    await setTestUser(user, createTestSession(user.id, { expiresAt: new Date(Date.now() - 1000) }));
    const { status, json } = await GET(app, "/api/v1/me", withAuth());
    expect(status).toBe(401);
    expectFail(json, "UNAUTHORIZED");
  });

  it("refuses a session once it is revoked", async () => {
    const user = await insertTestUser();
    const session = createTestSession(user.id);
    await setTestUser(user, session);
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(200);
    await db.delete(sessionTable).where(eq(sessionTable.id, session.id));
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(401);
  });

  it("refuses a session once its account is deleted", async () => {
    const user = await insertTestUser();
    await setTestUser(user);
    await db.delete(userTable).where(eq(userTable.id, user.id));
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(401);
  });

  it("reads a role changed since the session began at the next request", async () => {
    const user = await insertTestUser({ role: "user" });
    await setTestUser(user);
    await db.update(userTable).set({ role: "admin" }).where(eq(userTable.id, user.id));
    const { status, json } = await GET(app, "/api/v1/me", withAuth());
    expect(status).toBe(200);
    expect((json as { data: { role: string } }).data.role).toBe("admin");
  });

  /**
   * An outage is not a sign-out: the web reads a 401 as "session ended".
   * `getSession` either throws or returns `null` during an outage. The thrown
   * branch goes through the stand-in. The `null` branch needs the real
   * instance and a signed cookie whose session is gone.
   */
  describe("during a database outage", () => {
    it("answers 503, not 401, when a session cookie was presented", async () => {
      simulateDbOutage(true);
      const { status, json } = await GET(
        app,
        "/api/v1/me",
        withAuth({ headers: { cookie: `${env.sessionCookieName}=abc.def` } }),
      );
      expect(status).toBe(503);
      // From 500 up the envelope says "error" and withholds the message.
      expectError(json, "SERVICE_UNAVAILABLE");
    });

    it("answers 503 when the store returns no session for a signed cookie", async () => {
      useRealAuth();
      const client = new RealAuthClient(app);
      await client.signIn("person@example.test");
      await db.delete(sessionTable);

      simulateDbOutage(true);
      const { status, json } = await client.call("/api/v1/me");
      expect(status).toBe(503);
      expectError(json, "SERVICE_UNAVAILABLE");
    });

    it("answers 401 to that same cookie once the database is back", async () => {
      // The control: the 503 above comes from the probe, not from the missing row.
      useRealAuth();
      const client = new RealAuthClient(app);
      await client.signIn("person@example.test");
      await db.delete(sessionTable);

      const { status, json } = await client.call("/api/v1/me");
      expect(status).toBe(401);
      expectFail(json, "UNAUTHORIZED");
    });

    it("still answers 401 to a caller with no session cookie", async () => {
      simulateDbOutage(true);
      // No cookie, no probe: an anonymous caller costs no query.
      const { status, json } = await GET(app, "/api/v1/me");
      expect(status).toBe(401);
      expectFail(json, "UNAUTHORIZED");
    });

    it("still answers 401 to a caller with only another app's session cookie", async () => {
      // Another Better Auth app of the parent domain sets its own cookie.
      simulateDbOutage(true);
      const { status, json } = await GET(app, "/api/v1/me", {
        headers: { cookie: "better-auth.session_token=abc.def; x-session_token=1" },
      });
      expect(status).toBe(401);
      expectFail(json, "UNAUTHORIZED");
    });

    it("answers 401 when the database is reachable and the session is simply gone", async () => {
      // The control: a probe that always said "down" would pass the first case.
      const { status, json } = await GET(app, "/api/v1/me", {
        headers: { cookie: `${env.sessionCookieName}=abc.def` },
      });
      expect(status).toBe(401);
      expectFail(json, "UNAUTHORIZED");
    });
  });
});

/**
 * A request can carry a cookie the browser has since replaced, or another
 * local instance's (one cookie jar per host, whatever the port). Relaying
 * Better Auth's clearing cookie would sign the person out of their current
 * session.
 */
describe("a superseded session cookie", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  it("answers 401 without clearing the cookie the browser holds now", async () => {
    useRealAuth();
    const client = new RealAuthClient(app);
    await client.signIn("person@example.test");
    const superseded = client.cookieHeader();
    expect((await client.call("/api/auth/sign-out", {})).status).toBe(200);
    await client.signIn("person@example.test");
    expect(client.cookieHeader()).not.toBe(superseded);

    const response = await app.request("http://localhost/api/v1/me", {
      headers: { cookie: superseded },
    });
    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect((await client.call("/api/v1/me")).status).toBe(200);
  });
});

describe("the Better Auth stand-in", () => {
  it("refuses /api/auth/* outside useRealAuth(), and says why", async () => {
    // The stand-in fakes the session lookup only, not the auth endpoints.
    const reported: string[] = [];
    const spy = spyOn(console, "error").mockImplementation((line: unknown) => {
      reported.push(String(line));
    });
    try {
      const { status } = await GET(app, "/api/auth/get-session");
      expect(status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(reported.join("\n")).toContain("call useRealAuth() in this test");
  });
});

/**
 * The bound reads `createdAt`: `getSession` keeps moving `expiresAt` forward,
 * so a bound on it would roll forever.
 */
describe("the impersonation bound", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    simulateDbOutage(false);
  });

  it("refuses an impersonated session older than the bound", async () => {
    const operator = await insertTestUser({ role: "admin" });
    const target = await insertTestUser();
    await setTestUser(
      target,
      createTestSession(target.id, {
        impersonatedBy: operator.id,
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      }),
    );
    const { status, json } = await GET(app, "/api/v1/me", withAuth());
    expect(status).toBe(401);
    expectFail(json, "UNAUTHORIZED");
  });

  it("admits an impersonated session inside the bound", async () => {
    // The control: refusing every impersonated session would pass the test above.
    const operator = await insertTestUser({ role: "admin" });
    const target = await insertTestUser();
    await setTestUser(
      target,
      createTestSession(target.id, {
        impersonatedBy: operator.id,
        createdAt: new Date(Date.now() - 10 * 60 * 1000),
      }),
    );
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(200);
  });

  it("ends an impersonation once its operator is demoted, suspended or gone", async () => {
    // A ban deletes the operator's own sessions, not the impersonated
    // person's, so only this check ends it.
    const target = await insertTestUser();
    const impersonatedBy = (operatorId: string) =>
      setTestUser(target, createTestSession(target.id, { impersonatedBy: operatorId }));
    const ended = [
      await insertTestUser({ role: "user" }),
      await insertTestUser({ role: "admin", banned: true }),
    ];
    for (const operator of ended) {
      await impersonatedBy(operator.id);
      const { status, json } = await GET(app, "/api/v1/me", withAuth());
      expect(status).toBe(401);
      expectFail(json, "UNAUTHORIZED");
    }
    // `impersonated_by` cascades, so a deleted operator takes the session along.
    const gone = await insertTestUser({ role: "admin" });
    await impersonatedBy(gone.id);
    await db.delete(userTable).where(eq(userTable.id, gone.id));
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(401);

    // The control: a ban that has ended is none.
    const back = await insertTestUser({
      role: "admin",
      banned: true,
      banExpires: new Date(Date.now() - 60_000),
    });
    await impersonatedBy(back.id);
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(200);
  });

  it("leaves an ordinary old session alone", async () => {
    // The control: a bound on age alone would pass the two above.
    const user = await insertTestUser();
    await setTestUser(
      user,
      createTestSession(user.id, { createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000) }),
    );
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(200);
  });
});

/** Enforced inside `auth`. The Better Auth hook's budget covers `/api/auth/*` only. */
describe("the write ceiling", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    simulateDbOutage(false);
  });

  it("refuses a write once the account's budget is spent, and says when to retry", async () => {
    const user = await insertTestUser();
    await setTestUser(user, createTestSession(user.id));

    // Spent directly: `rate-limit.test.ts` covers the counter.
    await db
      .insert(throttle)
      .values({ key: `write:${user.id}`, count: 999, windowStart: sql`now()` });

    const { status, json, raw } = await POST(app, "/api/v1/probe", { any: "body" }, withAuth());
    expect(status).toBe(429);
    expectFail(json, "RATE_LIMITED");
    const wait = Number(raw.headers.get("retry-after"));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(raw.headers.get("ratelimit-policy")).toBe('"writes";q=120;w=60');
    expect(raw.headers.get("ratelimit")).toBe(`"writes";r=0;t=${wait}`);
  });

  it("does not limit reads", async () => {
    // The control: a budget on every method would pass the test above.
    const user = await insertTestUser();
    await setTestUser(user, createTestSession(user.id));
    await db
      .insert(throttle)
      .values({ key: `write:${user.id}`, count: 999, windowStart: sql`now()` });

    expect((await GET(app, "/api/v1/probe", withAuth())).status).toBe(200);
  });
});
