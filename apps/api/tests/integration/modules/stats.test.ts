import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { APP_VERSION_HEADER, CONSENT_VERSION, type ConsentChoice, LIMITS } from "@app/types";
import { consentCookieValue } from "@app/utils/consent";
import { asc, eq, like, sql } from "drizzle-orm";
import fc from "fast-check";
import { env } from "../../../src/config/env";
import {
  statsActivityDays,
  statsDaily,
  statsRawEvents,
  statsRawViews,
  statsSalts,
  throttle,
} from "../../../src/db/schema";
import { runTasks } from "../../../src/jobs/cleanup-tasks";
import { statsProblems } from "../../../src/modules/stats/boot";
import { statsMaintenance } from "../../../src/modules/stats/maintenance";
import {
  counted,
  recordActivity,
  rollUpPastDays,
  STATS_WRITES,
  STATS_WRITES_UNKNOWN,
  unknownAddress,
  VISITORS_PER_ADDRESS,
} from "../../../src/modules/stats/service";
import { expectFail } from "../../helpers/assertions";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../helpers/db";
import { createTestSession, insertTestUser, testAddress } from "../../helpers/factories";
import { GET, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15";
const ZONE = env.STATS_TIME_ZONE;

const consentOf = (choice: ConsentChoice) =>
  `consent=${consentCookieValue({ choice, version: CONSENT_VERSION, decidedAt: Date.now() })}`;

/** A browser's request from `address`, with the consent `choice` unless none. */
function from(
  address: string,
  { agent = BROWSER, choice = "granted" }: { agent?: string; choice?: ConsentChoice | null } = {},
) {
  return {
    headers: {
      "x-forwarded-for": address,
      "user-agent": agent,
      ...(choice ? { cookie: consentOf(choice) } : {}),
    },
  };
}

const VIEW = { platform: "web", pattern: "/invitations/[id]", entry: "/" } as const;

const rawViews = () => db.select().from(statsRawViews).orderBy(asc(statsRawViews.position));

/** A day `offset` days from today in the reporting zone, by the database's clock. */
const dayFromToday = (offset: number) => sql`((timezone(${ZONE}, now()))::date + ${offset}::int)`;

/** The day `months` months and `days` days before today, by the database's clock. */
const monthsAgo = (months: number, days: number) =>
  sql`((timezone(${ZONE}, now()))::date - make_interval(months => ${months}, days => ${days}))::date`;

/** The hourly rollup, then the daily cleanup's tasks. */
const runMaintenance = async () => {
  await rollUpPastDays();
  return runTasks(statsMaintenance());
};

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

describe("POST /api/v1/stats/views", () => {
  it("counts a view by its pattern, its referrer's host and its campaign's tokens", async () => {
    const answer = await POST(
      app,
      "/api/v1/stats/views",
      {
        ...VIEW,
        referrer: "https://news.example.org/a/path?q=secret",
        utmSource: "Newsletter",
        utmMedium: "email",
        utmCampaign: "autumn_2026",
      },
      from("203.0.113.1"),
    );
    expect(answer.status).toBe(204);
    const rows = await rawViews();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      platform: "web",
      pattern: "/invitations/[id]",
      entry: "/",
      referrerHost: "news.example.org",
      utmSource: "newsletter",
      utmMedium: "email",
      utmCampaign: "autumn_2026",
    });
    expect(rows[0]?.visitor).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a pattern outside STATS_PATTERNS, a path, a query or a key of its own, and drops a referrer's path and a campaign's free text", async () => {
    const outside = fc.oneof(
      fc.constantFrom("/invoices/3f2a", "/u/jane@example.org", "/?email=a@b.c", "/login?next=/x"),
      fc.webUrl({ withQueryParameters: true, withFragments: true }),
      fc.webPath().filter((path) => path.length > 1),
      fc.emailAddress().map((email) => `/${email}`),
    );
    const extraKey = fc.constantFrom("url", "path", "query", "email", "title", "properties");
    const notAToken = fc.oneof(
      fc.emailAddress(),
      fc.string({ minLength: 1 }).map((text) => `${text} words`),
      fc.string({ minLength: 65, maxLength: 65, unit: fc.constantFrom("a", "b", "1", "-") }),
    );
    await fc.assert(
      fc.asyncProperty(
        outside,
        extraKey,
        fc.webUrl({ withQueryParameters: true }),
        notAToken,
        // A host past the 253 characters a name holds, its labels each a name's.
        fc
          .array(fc.stringMatching(/^[a-z]{50,63}$/), { minLength: 5, maxLength: 6 })
          .map((labels) => `https://${labels.join(".")}.org/path`),
        async (pattern, key, referrer, utm, longReferrer) => {
          const asPattern = await POST(
            app,
            "/api/v1/stats/views",
            { ...VIEW, pattern },
            from("203.0.113.2"),
          );
          expect(asPattern.status).toBe(400);
          const asEntry = await POST(
            app,
            "/api/v1/stats/views",
            { ...VIEW, entry: pattern },
            from("203.0.113.2"),
          );
          expect(asEntry.status).toBe(400);
          const withKey = await POST(
            app,
            "/api/v1/stats/views",
            { ...VIEW, [key]: pattern },
            from("203.0.113.2"),
          );
          expect(withKey.status).toBe(400);
          await db.delete(statsRawViews);
          const kept = await POST(
            app,
            "/api/v1/stats/views",
            { ...VIEW, referrer, utmSource: utm, utmMedium: utm, utmCampaign: utm },
            from(`198.51.100.${(referrer.length % 250) + 1}`),
          );
          expect(kept.status).toBe(204);
          const [row] = await rawViews();
          expect(row?.referrerHost).toBe(new URL(referrer).host || null);
          expect([row?.utmSource, row?.utmMedium, row?.utmCampaign]).toEqual([null, null, null]);
          await db.delete(statsRawViews);
          await POST(
            app,
            "/api/v1/stats/views",
            { ...VIEW, referrer: longReferrer },
            from(`198.51.100.${(longReferrer.length % 250) + 1}`),
          );
          const [long] = await rawViews();
          expect(long?.referrerHost).toBeNull();
        },
      ),
      { seed: 20261120, numRuns: 25 },
    );
  });

  it("counts no robot, and no visitor without the consent the audience asks for", async () => {
    const sent = [
      from("203.0.113.3", {
        agent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      }),
      from("203.0.113.3", { agent: "curl/8.7.1" }),
      from("203.0.113.3", { choice: null }),
      from("203.0.113.3", { choice: "denied" }),
    ];
    for (const options of sent)
      expect((await POST(app, "/api/v1/stats/views", VIEW, options)).status).toBe(204);
    expect(await rawViews()).toEqual([]);
  });

  it("counts, under the exempt audience, every visitor but one who refused", () => {
    const visit = (consent: ConsentChoice | null) => ({
      clientAddress: testAddress("203.0.113.4"),
      userAgent: BROWSER,
      consent,
    });
    expect(counted(visit(null), "exempt")).toBe(true);
    expect(counted(visit("granted"), "exempt")).toBe(true);
    expect(counted(visit("denied"), "exempt")).toBe(false);
    expect(counted(visit(null), "consent")).toBe(false);
  });

  it("adds no visitor for an address's 21st user agent of the day, counting its view as the 20th's", async () => {
    for (let n = 1; n <= 21; n++)
      await POST(
        app,
        "/api/v1/stats/views",
        VIEW,
        from("203.0.113.5", { agent: `${BROWSER} v${n}` }),
      );
    const rows = await rawViews();
    expect(rows).toHaveLength(21);
    expect(new Set(rows.map((row) => row.visitor)).size).toBe(20);
    expect(rows[20]?.visitor).toBe(rows[19]?.visitor as string);
  });

  it("caps a host rotating its address inside one IPv6 /64 as one address", async () => {
    for (let n = 1; n <= 21; n++)
      await POST(
        app,
        "/api/v1/stats/views",
        VIEW,
        from(`2001:db8:12:3400::${n.toString(16)}`, { agent: `${BROWSER} v${n}` }),
      );
    const rows = await rawViews();
    expect(rows).toHaveLength(21);
    expect(new Set(rows.map((row) => row.source)).size).toBe(1);
    expect(new Set(rows.map((row) => row.visitor)).size).toBe(20);
  });

  it("answers 429 past an address's budget", async () => {
    expect((await POST(app, "/api/v1/stats/views", VIEW, from("203.0.113.6"))).status).toBe(204);
    // The budget's last view spent, written in its row rather than sent 120 times.
    const spent = await db
      .update(throttle)
      .set({ count: STATS_WRITES.limit })
      .where(like(throttle.key, "stats:%"))
      .returning({ key: throttle.key });
    expect(spent).toHaveLength(1);
    const refused = await POST(app, "/api/v1/stats/views", VIEW, from("203.0.113.6"));
    expect(refused.status).toBe(429);
    expectFail(refused.json, "RATE_LIMITED");
    expect(refused.raw.headers.get("retry-after")).not.toBeNull();
  });
});

/**
 * With no trusted header, every visitor would share one address and its
 * caps, and be refused in silence.
 */
describe("a view with no client address", () => {
  /** A browser's request with no trusted header, through an app that reads no socket peer. */
  const unknown = (agent: string) => ({
    headers: { "user-agent": agent, cookie: consentOf("granted") },
  });

  const sharedBucket = () => db.select().from(throttle).where(eq(throttle.key, "stats:unknown"));

  it("caps no visitor past one address's bounds, spends one budget sized for a site, and warns once", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    try {
      unknownAddress.warned = false;
      // Past both of an address's bounds: 121 views, each of a user agent of its own.
      for (let n = 1; n <= 121; n++) {
        const answered = await POST(app, "/api/v1/stats/views", VIEW, unknown(`${BROWSER} v${n}`));
        expect(answered.status).toBe(204);
      }

      const rows = await rawViews();
      expect(rows).toHaveLength(121);
      expect(new Set(rows.map((row) => row.visitor)).size).toBe(121);
      expect((await sharedBucket()).map((row) => row.count)).toEqual([121]);
      const lines = warned.mock.calls.filter(([line]) =>
        String(line).includes("no client address"),
      );
      expect(lines).toHaveLength(1);
    } finally {
      warned.mockRestore();
    }
  });

  it("answers 429 once the shared budget is spent: never unbounded", async () => {
    expect((await POST(app, "/api/v1/stats/views", VIEW, unknown(BROWSER))).status).toBe(204);
    // The budget's last view spent, written in its row rather than sent 2 400 times.
    await db
      .update(throttle)
      .set({ count: STATS_WRITES_UNKNOWN.limit })
      .where(eq(throttle.key, "stats:unknown"));
    const refused = await POST(app, "/api/v1/stats/views", VIEW, unknown(BROWSER));
    expect(refused.status).toBe(429);
    expectFail(refused.json, "RATE_LIMITED");
    expect(STATS_WRITES_UNKNOWN.limit).toBe(120 * VISITORS_PER_ADDRESS);
  });
});

describe("POST /api/v1/stats/events", () => {
  it("refuses a name the registry does not hold", async () => {
    const unknown = await POST(
      app,
      "/api/v1/stats/events",
      { ...VIEW, name: "jane@example.org" },
      from("203.0.113.7"),
    );
    expect(unknown.status).toBe(400);
    expect(await db.select().from(statsRawEvents)).toEqual([]);
  });

  it("counts a name of the registry with no property, and refuses one with a property", async () => {
    const event = { ...VIEW, name: "sign_up_started" };
    expect((await POST(app, "/api/v1/stats/events", event, from("203.0.113.7"))).status).toBe(204);
    const withProperty = await POST(
      app,
      "/api/v1/stats/events",
      { ...event, properties: { title: "x" } },
      from("203.0.113.7"),
    );
    expect(withProperty.status).toBe(400);
    const rows = await db.select().from(statsRawEvents);
    expect(rows.map((row) => row.name)).toEqual(["sign_up_started"]);
  });
});

describe("the statistics' rollup", () => {
  /** A raw view of the day `offset` days from today, by `visitor`. */
  const viewOf = (offset: number, visitor: string, pattern = "/") => ({
    day: dayFromToday(offset),
    visitor,
    source: "b".repeat(64),
    platform: "web" as const,
    pattern,
    entry: "/",
  });

  it("rolls a day up in parts of its visitors whose counts add up to one pass's", async () => {
    // Visitors under every first digit, some seen twice, on two patterns.
    const visitors = [..."0123456789abcdef"].map((digit) => digit.repeat(64));
    await db
      .insert(statsRawViews)
      .values([
        ...visitors.map((visitor) => viewOf(-1, visitor)),
        ...visitors.slice(0, 5).map((visitor) => viewOf(-1, visitor)),
        ...visitors.slice(3, 9).map((visitor) => viewOf(-1, visitor, "/login")),
      ]);
    await db.insert(statsSalts).values({ day: dayFromToday(-1), salt: "a".repeat(64) });

    expect(await rollUpPastDays()).toEqual({ rolledUp: 1, failed: [] });

    const rows = await db.select().from(statsDaily);
    // More than one row a pattern: the day was counted in parts.
    expect(rows.filter((row) => row.pattern === "/").length).toBeGreaterThan(1);
    const sums = (pattern: string) =>
      rows
        .filter((row) => row.pattern === pattern)
        .reduce(
          (sum, row) => ({ visitors: sum.visitors + row.visitors, views: sum.views + row.views }),
          { visitors: 0, views: 0 },
        );
    expect(sums("/")).toEqual({ visitors: 16, views: 21 });
    expect(sums("/login")).toEqual({ visitors: 6, views: 6 });
    expect(await db.select().from(statsRawViews)).toEqual([]);
    expect(await db.select().from(statsSalts)).toEqual([]);
  });

  it("reports a day that fails and still rolls up the day after it", async () => {
    await db.insert(statsRawViews).values([viewOf(-2, "1".repeat(64)), viewOf(-1, "2".repeat(64))]);
    await db.insert(statsSalts).values([
      { day: dayFromToday(-2), salt: "a".repeat(64) },
      { day: dayFromToday(-1), salt: "c".repeat(64) },
    ]);
    // The day before yesterday's counts cannot be written.
    await db.execute(sql`
      CREATE FUNCTION refuse_old_day() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF new.day < (timezone('${sql.raw(ZONE)}', now()))::date - 1
          THEN RAISE EXCEPTION 'refused'; END IF; RETURN new; END $$`);
    await db.execute(sql`
      CREATE TRIGGER refuse_old_day BEFORE INSERT ON stats_daily
        FOR EACH ROW EXECUTE FUNCTION refuse_old_day()`);

    const outcome = await rollUpPastDays().finally(async () => {
      await db.execute(sql`DROP TRIGGER refuse_old_day ON stats_daily`);
      await db.execute(sql`DROP FUNCTION refuse_old_day()`);
    });

    expect(outcome.rolledUp).toBe(1);
    expect(outcome.failed).toHaveLength(1);
    const left = await db.select({ visitor: statsRawViews.visitor }).from(statsRawViews);
    expect(left).toEqual([{ visitor: "1".repeat(64) }]);
    expect(await db.select().from(statsDaily)).toHaveLength(1);
    expect(await db.select().from(statsSalts)).toHaveLength(1);
  });
});

describe("the statistics' maintenance", () => {
  it("leaves no row of a past day carrying a hash, and that day's salt gone, its counts kept", async () => {
    await POST(app, "/api/v1/stats/views", VIEW, from("203.0.113.8"));
    const [today] = await rawViews();
    // Yesterday's rows and salt, as the routes wrote them then.
    await db.insert(statsSalts).values({ day: dayFromToday(-1), salt: "a".repeat(64) });
    const yesterday = {
      day: dayFromToday(-1),
      source: "b".repeat(64),
      platform: "web" as const,
      pattern: "/",
      entry: "/",
    };
    await db.insert(statsRawViews).values([
      { ...yesterday, visitor: "c".repeat(64) },
      { ...yesterday, visitor: "c".repeat(64) },
      { ...yesterday, visitor: "d".repeat(64) },
    ]);
    await db
      .insert(statsRawEvents)
      .values({ ...yesterday, visitor: "d".repeat(64), name: "item_created" });

    const outcome = await runMaintenance();
    expect(outcome.failures).toEqual([]);

    const past = sql`day < (timezone(${ZONE}, now()))::date`;
    expect(await db.select().from(statsRawViews).where(past)).toEqual([]);
    expect(await db.select().from(statsRawEvents).where(past)).toEqual([]);
    expect(await db.select().from(statsSalts).where(past)).toEqual([]);
    // Today's are today's still.
    expect((await rawViews()).map((row) => row.id)).toEqual([today?.id as string]);
    expect(await db.select().from(statsSalts)).toHaveLength(1);

    // Summed over the parts the day was counted in.
    const counts = () =>
      db
        .select({
          stage: statsDaily.stage,
          visitors: sql<number>`sum(${statsDaily.visitors})::int`,
          views: sql<number>`sum(${statsDaily.views})::int`,
        })
        .from(statsDaily)
        .groupBy(statsDaily.stage)
        .orderBy(asc(statsDaily.stage));
    expect(await counts()).toEqual([
      { stage: "item_created", visitors: 1, views: 1 },
      { stage: null, visitors: 2, views: 3 },
    ]);
    // Run again, it finds nothing left of that day to count twice.
    await runMaintenance();
    expect(await counts()).toEqual([
      { stage: "item_created", visitors: 1, views: 1 },
      { stage: null, visitors: 2, views: 3 },
    ]);
  });

  it(`purges a count and a day of activity of ${LIMITS.statsKeptMonths} months and a day, and keeps one of a day less`, async () => {
    const person = await insertTestUser();
    const count = { pattern: "/", entry: "/", platform: "web" as const, visitors: 1, views: 1 };
    await db.insert(statsDaily).values([
      { ...count, day: monthsAgo(LIMITS.statsKeptMonths, 1), stage: "old" },
      { ...count, day: monthsAgo(LIMITS.statsKeptMonths - 1, 30), stage: "kept" },
    ]);
    await db.insert(statsActivityDays).values([
      { personId: person.id, platform: "web", day: monthsAgo(LIMITS.statsKeptMonths, 1) },
      { personId: person.id, platform: "mobile", day: monthsAgo(LIMITS.statsKeptMonths - 1, 30) },
    ]);

    expect((await runMaintenance()).failures).toEqual([]);

    expect((await db.select().from(statsDaily)).map((row) => row.stage)).toEqual(["kept"]);
    expect((await db.select().from(statsActivityDays)).map((row) => row.platform)).toEqual([
      "mobile",
    ]);
  });
});

describe("a person's day of activity", () => {
  const daysOf = (personId: string) =>
    db
      .select({ platform: statsActivityDays.platform })
      .from(statsActivityDays)
      .where(eq(statsActivityDays.personId, personId))
      .orderBy(asc(statsActivityDays.platform));

  it("is one row however many requests, a second request writing nothing", async () => {
    const person = await insertTestUser();
    await setTestUser(person);
    const first = await countStatements(() => GET(app, "/api/v1/me", withAuth()));
    const second = await countStatements(() => GET(app, "/api/v1/me", withAuth()));
    await GET(app, "/api/v1/me", withAuth());
    expect(second).toBe(first - 1);
    expect(await daysOf(person.id)).toEqual([{ platform: "web" }]);
  });

  it("is the mobile's when the request carries the mobile's header", async () => {
    const person = await insertTestUser();
    await setTestUser(person);
    await GET(app, "/api/v1/me", withAuth({ headers: { [APP_VERSION_HEADER]: "1.0.0" } }));
    await GET(app, "/api/v1/me", withAuth());
    expect(await daysOf(person.id)).toEqual([{ platform: "web" }, { platform: "mobile" }]);
  });

  it("is the database's day, kept by the process once that is its own day too", async () => {
    // The host's clock a day ahead: the day written is the database's, not the process's.
    const ahead = await insertTestUser();
    const tomorrow = new Date(Date.now() + 26 * 60 * 60 * 1000);
    expect(await countStatements(() => recordActivity(ahead.id, "web", tomorrow))).toBe(1);
    expect(await countStatements(() => recordActivity(ahead.id, "web", tomorrow))).toBe(1);
    const days = await db
      .select({ day: statsActivityDays.day, today: sql<string>`${dayFromToday(0)}::text` })
      .from(statsActivityDays)
      .where(eq(statsActivityDays.personId, ahead.id));
    expect(days.map((row) => row.day)).toEqual([days[0]?.today as string]);
    // On one day, the second writes nothing.
    const same = await insertTestUser();
    expect(await countStatements(() => recordActivity(same.id, "web"))).toBe(1);
    expect(await countStatements(() => recordActivity(same.id, "web"))).toBe(0);
  });

  it("is never written while an operator acts as the person", async () => {
    const operator = await insertTestUser({ role: "admin" });
    const person = await insertTestUser();
    await setTestUser(person, createTestSession(person.id, { impersonatedBy: operator.id }));
    expect((await GET(app, "/api/v1/me", withAuth())).status).toBe(200);
    expect(await daysOf(person.id)).toEqual([]);
    expect(await daysOf(operator.id)).toEqual([]);
  });
});

describe("the statistics' boot", () => {
  it("warns a deployment counting by consent that builds no banner, naming both ways out", () => {
    const deployment = { production: true, loopbackOnly: false };
    const none = statsProblems({ ...deployment, audience: "consent", bannerKey: false });
    expect(none.refused).toEqual([]);
    expect(none.warned).toHaveLength(1);
    expect(none.warned[0]).toContain("NEXT_PUBLIC_POSTHOG_KEY");
    expect(none.warned[0]).toContain("STATS_AUDIENCE=exempt");
    for (const fine of [
      { audience: "consent" as const, bannerKey: true },
      { audience: "exempt" as const, bannerKey: false },
    ])
      expect(statsProblems({ ...deployment, ...fine })).toEqual({ refused: [], warned: [] });
  });
});
