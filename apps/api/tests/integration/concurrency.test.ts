import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { basename, join } from "node:path";
import { filesIn } from "@app/testing/files";
import {
  API_ROUTES,
  CONSENT_VERSION,
  ON_DEMAND_JOBS,
  ROUTE_OWNER,
  type RouteEntry,
} from "@app/types";
import { consentCookieValue } from "@app/utils/consent";
import { eq, sql } from "drizzle-orm";
import { env } from "../../src/config/env";
import { startJobSender, stopJobSender } from "../../src/db/jobs";
import { rawRows } from "../../src/db/returning";
import { account, statsDaily, user } from "../../src/db/schema";
import { migrateJobs } from "../../src/integrations/pg-boss";
import { setSignInOptions } from "../../src/modules/auth/sign-in-options";
import { rollUpPastDays } from "../../src/modules/stats";
import { clearTestUser, useRealAuth } from "../helpers/auth-mock";
import { beside, type Case } from "../helpers/concurrency";
import { db, jobsConnection, resetDb, whileLocked } from "../helpers/db";
import {
  googleClaims,
  type KeySet,
  type SigningKey,
  serveKeys,
  sign,
  signingKey,
  useKeys,
} from "../helpers/id-tokens";
import { API_ROOT } from "../helpers/paths";
import { RealAuthClient, testOtp } from "../helpers/real-auth";
import { POST } from "../helpers/request";
import { createTestApp } from "../helpers/test-app";

/**
 * Runs every write of `API_ROUTES` while a second connection holds its rows.
 * The write must wait, then answer from the committed change. Cases live in
 * `modules/<m>.concurrency.ts`, keyed by `WriteRouteOf<"<m>">`, so a write without a case fails the typecheck.
 *
 * This catches a guard read without its lock, locks taken in the wrong order, and a lock over a join Postgres refuses.
 */

const SUFFIX = ".concurrency.ts";

function uncovered(
  routes: Readonly<Record<string, RouteEntry>>,
  cases: Readonly<Record<string, unknown>>,
): { missing: string[]; stray: string[] } {
  const writes = Object.entries(routes)
    .filter(([key]) => !key.startsWith("GET "))
    .map(([key]) => key);
  return {
    missing: writes.filter((key) => !(key in cases)).sort(),
    stray: Object.keys(cases)
      .filter((key) => !writes.includes(key))
      .sort(),
  };
}

/** Modules that declare a write but have no cases file. */
export function unfiled(
  owners: Readonly<Record<string, string>>,
  files: readonly string[],
): string[] {
  const filed = new Set(files.map((file) => basename(file, SUFFIX)));
  return [
    ...new Set(
      Object.entries(owners)
        .filter(([key, owner]) => !key.startsWith("GET ") && !filed.has(owner))
        .map(([, owner]) => owner),
    ),
  ].sort();
}

async function moduleCases(
  files: readonly string[],
): Promise<Record<string, Record<string, Case>>> {
  const modules = new Set<string>(Object.values(ROUTE_OWNER));
  const found: Record<string, Record<string, Case>> = {};
  for (const file of files) {
    const module = basename(file, SUFFIX);
    if (!modules.has(module)) continue;
    const exported = (await import(join(API_ROOT, file))) as Record<string, unknown>;
    found[module] = Object.assign(
      {},
      ...Object.entries(exported)
        .filter(([name]) => name.endsWith("_CASES"))
        .map(([, cases]) => cases),
    );
  }
  return found;
}

const FILES = await filesIn(`tests/**/*${SUFFIX}`, { cwd: API_ROOT });
const MODULE_CASES = await moduleCases(FILES);

const app = createTestApp();

const CASES: Record<string, Case> = Object.assign({}, ...Object.values(MODULE_CASES));

describe("every write has its concurrency case", () => {
  it("covers each write of API_ROUTES, and no other operation", () => {
    expect(uncovered(API_ROUTES, CASES)).toEqual({ missing: [], stray: [] });
  });

  it("finds each module's cases in its own file, naming its writes alone", () => {
    expect(unfiled(ROUTE_OWNER, FILES)).toEqual([]);
    const elsewhere = Object.entries(MODULE_CASES).flatMap(([module, cases]) =>
      Object.keys(cases)
        .filter((key) => (ROUTE_OWNER as Record<string, string>)[key] !== module)
        .map((key) => `${module}: ${key}`),
    );
    expect(elsewhere).toEqual([]);
  });

  it("reads every file of cases, each named for a module", () => {
    const unread = FILES.filter((file) => !(basename(file, SUFFIX) in MODULE_CASES));
    expect(unread).toEqual([]);
  });

  it("refuses a module with a write and no file of cases, and asks none of a module that only reads", () => {
    const owners = {
      "POST /api/v1/notes": "notes",
      "GET /api/v1/notes": "notes",
      "GET /api/v1/reports": "reports",
      "POST /api/v1/realtime": "realtime",
    };
    expect(unfiled(owners, ["tests/integration/modules/realtime.concurrency.ts"])).toEqual([
      "notes",
    ]);
    expect(
      unfiled(owners, [
        "tests/integration/modules/notes.concurrency.ts",
        "tests/integration/modules/realtime.concurrency.ts",
      ]),
    ).toEqual([]);
  });

  it("reports a write added without its case, and none for a read", () => {
    const planted: Record<string, RouteEntry> = {
      ...(API_ROUTES as Record<string, RouteEntry>),
      "POST /api/v1/planted": { status: 201, tenancy: "organization" } as RouteEntry,
      "GET /api/v1/planted": { status: 200, tenancy: "organization" } as RouteEntry,
    };
    expect(uncovered(planted, CASES)).toEqual({ missing: ["POST /api/v1/planted"], stray: [] });
  });
});

describe("each write beside a second connection holding its rows", () => {
  beforeAll(async () => {
    // Every queue a write may enqueue on: a broadcast's test send, a run's check, a module's job.
    await migrateJobs(jobsConnection(), ON_DEMAND_JOBS);
    await startJobSender();
  });
  afterAll(stopJobSender);

  beforeEach(async () => {
    await resetDb();
    // Every queue a write may enqueue on: a broadcast's test send, a run's check, a module's job.
    await migrateJobs(jobsConnection(), ON_DEMAND_JOBS);
    clearTestUser();
  });

  for (const [operation, { name, run }] of Object.entries(CASES)) {
    it(`${operation}: ${name}`, run);
  }
});

/**
 * The rollup holds the day's advisory lock and a view takes the same key shared,
 * so a hand-run cleanup and a late view never count a row twice or lose one.
 */
describe("the statistics' rollup beside a writer of its day", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
  });

  const yesterday = sql`(timezone(${env.STATS_TIME_ZONE}, now()))::date - 1`;
  const raw = (visitor: string) =>
    sql`insert into stats_raw_views (day, visitor, source, platform, pattern, entry)
      values (${yesterday}, ${visitor}, ${"b".repeat(64)}, 'web', '/', '/')`;
  const summed = async () =>
    rawRows<{ visitors: number; views: number }>(
      await db.execute(
        sql`select coalesce(sum(visitors), 0)::int as visitors, coalesce(sum(views), 0)::int as views from ${statsDaily}`,
      ),
    )[0];

  it("waits for a view still writing its day, then counts it once", async () => {
    await db.execute(
      sql`insert into stats_salts (day, salt) values (${yesterday}, ${"a".repeat(64)})`,
    );
    await beside(
      async (tx) => {
        await tx`select pg_advisory_xact_lock_shared(hashtextextended('stats-day:' || ((timezone(${env.STATS_TIME_ZONE}, now()))::date - 1)::text, 0))`;
        await tx`insert into stats_raw_views (day, visitor, source, platform, pattern, entry)
          values ((timezone(${env.STATS_TIME_ZONE}, now()))::date - 1, ${"1".repeat(64)}, ${"b".repeat(64)}, 'web', '/', '/')`;
      },
      () => rollUpPastDays(),
    );
    expect(await summed()).toEqual({ visitors: 1, views: 1 });
    const left = rawRows<{ n: number }>(
      await db.execute(
        sql`select (select count(*) from stats_raw_views)::int + (select count(*) from stats_salts)::int as n`,
      ),
    );
    expect(left[0]?.n).toBe(0);
  });

  it("makes a view wait while its day's rollup holds the day", async () => {
    const answer = await beside(
      (tx) =>
        tx`select pg_advisory_xact_lock(hashtextextended('stats-day:' || ((timezone(${env.STATS_TIME_ZONE}, now()))::date)::text, 0))`,
      () =>
        POST(
          app,
          "/api/v1/stats/views",
          { platform: "web", pattern: "/", entry: "/" },
          {
            headers: {
              "x-forwarded-for": "203.0.113.51",
              "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0",
              cookie: `consent=${consentCookieValue({ choice: "granted", version: CONSENT_VERSION, decidedAt: Date.now() })}`,
            },
          },
        ),
    );
    expect(answer.status).toBe(204);
  });

  it("waits for another rollup of the day, and counts nothing it counted", async () => {
    await db.execute(raw("2".repeat(64)));
    await beside(
      async (tx) => {
        // Another run counting the day: its counts written, its rows deleted, uncommitted.
        await tx`select pg_advisory_xact_lock(hashtextextended('stats-day:' || ((timezone(${env.STATS_TIME_ZONE}, now()))::date - 1)::text, 0))`;
        await tx`insert into stats_daily (day, pattern, entry, platform, visitors, views)
          values ((timezone(${env.STATS_TIME_ZONE}, now()))::date - 1, '/', '/', 'web', 1, 1)`;
        await tx`delete from stats_raw_views`;
      },
      () => rollUpPastDays(),
    );
    expect(await summed()).toEqual({ visitors: 1, views: 1 });
  });
});

describe("a guest's links beside one another", () => {
  const NONCE = "raw-nonce-0123456789";
  let key: SigningKey;
  let keys: KeySet;
  let restore: () => void = () => {};

  beforeAll(async () => {
    key = await signingKey("key-1");
    keys = serveKeys([key]);
  });
  afterAll(() => keys.peer.stop());
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    useRealAuth();
    const keysRestore = useKeys({ google: keys.url, apple: keys.url });
    const optionsRestore = setSignInOptions({ anonymous: true });
    restore = () => {
      optionsRestore();
      keysRestore();
    };
  });
  afterEach(() => restore());

  async function guest(): Promise<{ client: RealAuthClient; userId: string }> {
    const client = new RealAuthClient(app);
    expect((await client.call("/api/auth/sign-in/anonymous", {})).status).toBe(200);
    const me = await client.call<{ data: { id: string } }>("/api/v1/me");
    return { client, userId: me.json.data.id };
  }
  const guestRow = async (id: string) => (await db.select().from(user).where(eq(user.id, id)))[0];

  it("refuses a link by code that waited on a link by token, which committed first", async () => {
    const g = await guest();
    expect(
      (
        await g.client.call("/api/auth/email-otp/request-email-change", {
          newEmail: "code@example.test",
        })
      ).status,
    ).toBe(200);
    const answer = await whileLocked(
      (tx) => tx`select id from "user" where id = ${g.userId} for update`,
      () =>
        g.client.call<{ code?: string }>("/api/auth/email-otp/change-email", {
          newEmail: "code@example.test",
          otp: testOtp(),
        }),
      {
        waiters: 1,
        // The link by token, as it commits under the row's lock.
        meanwhile: (tx) =>
          tx`update "user" set email = 'token@example.test', email_verified = true, is_anonymous = false where id = ${g.userId}`,
      },
    );
    expect(answer.status).toBe(409);
    expect(answer.json.code).toBe("CONFLICT");
    expect((await guestRow(g.userId))?.email).toBe("token@example.test");
  });

  it("refuses a link by token that waited on a link by code, which committed first", async () => {
    const g = await guest();
    const token = await sign(key, await googleClaims("ios", NONCE));
    const answer = await whileLocked(
      (tx) => tx`select id from "user" where id = ${g.userId} for update`,
      () =>
        g.client.call<{ code?: string }>("/api/auth/link-social", {
          provider: "google",
          idToken: { token, nonce: NONCE },
        }),
      {
        waiters: 1,
        meanwhile: (tx) =>
          tx`update "user" set email = 'code@example.test', email_verified = true, is_anonymous = false where id = ${g.userId}`,
      },
    );
    expect(answer.status).toBe(409);
    expect(answer.json.code).toBe("CONFLICT");
    expect(await db.select().from(account)).toEqual([]);
    expect((await guestRow(g.userId))?.email).toBe("code@example.test");
  });

  it("answers ACCOUNT_EXISTS to the second of two guests linking one sub at once", async () => {
    const first = await guest();
    const second = await guest();
    const token = await sign(key, await googleClaims("ios", NONCE));
    const answer = await whileLocked(
      // The first guest's link, its account row written and not yet committed.
      (tx) =>
        tx`insert into account (id, account_id, provider_id, user_id, created_at, updated_at)
          values (gen_random_uuid(), 'google-sub-1', 'google', ${first.userId}, now(), now())`,
      () =>
        second.client.call<{ code?: string }>("/api/auth/link-social", {
          provider: "google",
          idToken: { token, nonce: NONCE },
        }),
      { waiters: 1 },
    );
    expect(answer.status).toBe(409);
    expect(answer.json.code).toBe("ACCOUNT_EXISTS");
    expect((await guestRow(second.userId))?.isAnonymous).toBe(true);
  });
});
