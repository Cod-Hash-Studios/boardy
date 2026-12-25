import { beforeEach, describe, expect, it } from "bun:test";
import { type CalendarDay, LIMITS, monthsBefore } from "@app/types";
import type { StatsPlatform } from "@app/types/modules/stats/enums";
import { type StatsWindow, statsWindowSchema } from "@app/types/modules/stats/inputs";
import { addDays } from "@app/utils/calendar";
import { sql } from "drizzle-orm";
import { rawRows } from "../../../src/db/returning";
import { member, organization, statsActivityDays, statsDaily } from "../../../src/db/schema";
import {
  type Activations,
  activatedNobody,
  type StatsBounds,
  type StatsDefinitions,
} from "../../../src/modules/stats";
import { productNumbers } from "../../../src/modules/stats/numbers";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestUser } from "../../helpers/factories";

const ZONE = "Europe/Paris";

/** Two weeks from a Monday; the previous period, the two weeks before. */
const WINDOW: StatsWindow = statsWindowSchema.parse({ from: "2026-01-05", to: "2026-01-18" });

const account = async (createdAt: string) =>
  (await insertTestUser({ createdAt: new Date(createdAt) })).id;

const team = async (createdAt: string) => {
  const id = crypto.randomUUID();
  await db.insert(organization).values({ id, name: id, slug: id, createdAt: new Date(createdAt) });
  return id;
};

const join = (organizationId: string, userId: string, createdAt: string) =>
  db.insert(member).values({
    id: crypto.randomUUID(),
    organizationId,
    userId,
    role: "owner",
    createdAt: new Date(createdAt),
  });

const active = (personId: string, day: string, platform: StatsPlatform = "web") =>
  db.insert(statsActivityDays).values({ personId, day, platform });

/** The definitions of a product that defines nothing but what a test gives. */
const defined = (given: Partial<StatsDefinitions> = {}): StatsDefinitions => ({
  activatedSince: activatedNobody,
  onboardingSteps: [],
  revenueSources: [],
  ...given,
});

/** A hook answering `current` within the window's bounds, `previous` within the period's before. */
const activating =
  (current: Activations, previous: Activations) =>
  async (bounds: StatsBounds): Promise<Activations> =>
    bounds.from.getTime() === new Date("2026-01-04T23:00:00Z").getTime() ? current : previous;

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

describe("the person half", () => {
  it("counts each person once a stage, by the platform of their first day, beside the period before", async () => {
    const a = await account("2026-01-06T10:00:00Z");
    const b = await account("2026-01-08T10:00:00Z");
    const c = await account("2025-12-23T10:00:00Z");
    // a: web first, then mobile; b: mobile; c: web, in the period before.
    await active(a, "2026-01-06", "web");
    await active(a, "2026-01-07", "mobile");
    await active(b, "2026-01-08", "mobile");
    await active(c, "2025-12-23", "web");
    const first = await team("2026-01-06T11:00:00Z");
    const second = await team("2026-01-09T11:00:00Z");
    const before = await team("2025-12-24T11:00:00Z");
    await join(first, a, "2026-01-06T11:00:00Z");
    await join(second, a, "2026-01-09T11:00:00Z");
    await join(before, c, "2025-12-24T11:00:00Z");

    const numbers = await productNumbers(
      WINDOW,
      defined({
        // a twice, the first organization twice: each counted once.
        activatedSince: activating(
          { persons: [a, a, b], organizations: [first, first] },
          { persons: [c], organizations: [] },
        ),
      }),
      ZONE,
    );

    expect(numbers.window).toEqual({
      from: "2026-01-05",
      to: "2026-01-18",
      previousFrom: "2025-12-22",
      previousTo: "2026-01-04",
      zone: ZONE,
    });
    expect(numbers.persons.signedUp).toEqual({
      current: { total: 2, web: 1, mobile: 1 },
      previous: { total: 1, web: 1, mobile: 0 },
    });
    expect(numbers.persons.onboarded).toEqual({
      current: { total: 1, web: 1, mobile: 0 },
      previous: { total: 1, web: 1, mobile: 0 },
    });
    expect(numbers.persons.activated).toEqual({
      current: { total: 2, web: 1, mobile: 1 },
      previous: { total: 1, web: 1, mobile: 0 },
    });
    expect(numbers.organizations).toEqual({
      created: { current: 2, previous: 1 },
      active: { current: 2, previous: 1 },
      activated: { current: 1, previous: 0 },
    });
    expect(numbers.actives).toEqual({
      daily: { current: 0, previous: 0 },
      weekly: { current: 0, previous: 0 },
      monthly: { current: 3, previous: 1 },
      lapsed: { current: 1, previous: 0 },
    });
  });

  it("starts a day at midnight in the reporting zone, not in UTC", async () => {
    // 00:30 in Paris on the window's first day, 23:30 UTC the day before.
    await account("2026-01-04T23:30:00Z");
    // 23:30 in Paris on its last day; 00:30 in Paris the day after.
    await account("2026-01-18T22:30:00Z");
    await account("2026-01-18T23:30:00Z");

    const numbers = await productNumbers(WINDOW, defined(), ZONE);

    expect(numbers.persons.signedUp.current.total).toBe(2);
    expect(numbers.persons.signedUp.previous.total).toBe(0);
    expect(numbers.cohorts.map(({ from, size }) => ({ from, size }))).toEqual([
      { from: "2026-01-05", size: 1 },
      { from: "2026-01-12", size: 1 },
    ]);
  });
});

/**
 * The cleanup erases a lapsed guest. Counted as a signup, it would shrink a
 * past period's numbers at the next read.
 */
describe("a guest account", () => {
  it("is no signup and no cohort's person, active or not, until it is linked", async () => {
    const person = await account("2026-01-06T10:00:00Z");
    const guest = await insertTestUser({
      createdAt: new Date("2026-01-07T10:00:00Z"),
      isAnonymous: true,
    });
    await active(person, "2026-01-06");
    await active(guest.id, "2026-01-07");

    const numbers = await productNumbers(WINDOW, defined(), ZONE);

    expect(numbers.persons.signedUp.current).toEqual({ total: 1, web: 1, mobile: 0 });
    expect(numbers.cohorts).toEqual([{ from: "2026-01-05", size: 1, retained: [1, 0] }]);
  });
});

describe("the cohorts", () => {
  it("retain, block by block, the persons hand-counted", async () => {
    const p = await account("2026-01-05T09:00:00Z");
    const q = await account("2026-01-07T09:00:00Z");
    await account("2026-01-11T09:00:00Z");
    const s = await account("2026-01-12T09:00:00Z");
    await active(p, "2026-01-05");
    await active(p, "2026-01-13");
    await active(q, "2026-01-06");
    await active(q, "2026-01-08", "mobile");
    await active(s, "2026-01-14");
    // Past the window: no block of it.
    await active(s, "2026-01-19");

    const { cohorts } = await productNumbers(WINDOW, defined(), ZONE);

    // Block 0: p, q and one never active; p came back in block 1. Block 1: s.
    expect(cohorts).toEqual([
      { from: "2026-01-05", size: 3, retained: [2, 1] },
      { from: "2026-01-12", size: 1, retained: [1] },
    ]);
  });
});

describe("the visitor half", () => {
  it("sums the landings, the sign-up page, sign-up started and each onboarding step, by platform, channel and entry", async () => {
    const row = (values: Partial<typeof statsDaily.$inferInsert>) =>
      db.insert(statsDaily).values({
        day: "2026-01-06",
        pattern: "/",
        entry: "/",
        platform: "web",
        visitors: 1,
        views: 1,
        ...values,
      });
    await row({ visitors: 10, utmSource: "newsletter", referrerHost: "mail.example" });
    await row({ visitors: 4, referrerHost: "search.example" });
    await row({ pattern: "/login", visitors: 6, utmSource: "newsletter" });
    await row({ pattern: "/login", entry: "/login", visitors: 2 });
    await row({
      stage: "sign_up_started",
      pattern: "/login",
      visitors: 3,
      utmSource: "newsletter",
    });
    // Not a landing, nor a stage read: left out.
    await row({ pattern: "/terms", visitors: 50 });
    await row({ day: "2025-12-30", visitors: 7, platform: "mobile" });

    const { visitors } = await productNumbers(
      WINDOW,
      defined({ onboardingSteps: ["sign_up_started"] }),
      ZONE,
    );

    expect(visitors.total).toEqual({
      current: {
        visitors: 16,
        signUpPage: 8,
        signUpStarted: 3,
        onboarding: [{ step: "sign_up_started", visitors: 3 }],
      },
      previous: {
        visitors: 7,
        signUpPage: 0,
        signUpStarted: 0,
        onboarding: [{ step: "sign_up_started", visitors: 0 }],
      },
    });
    const newsletter = visitors.byChannel.find(({ channel }) => channel === "newsletter");
    expect(newsletter?.stages.current).toMatchObject({
      visitors: 10,
      signUpPage: 6,
      signUpStarted: 3,
    });
    const direct = visitors.byChannel.find(({ channel }) => channel === null);
    expect(direct?.stages).toMatchObject({ current: { visitors: 2 }, previous: { visitors: 7 } });
    const mobile = visitors.byPlatform.find(({ platform }) => platform === "mobile");
    expect(mobile?.stages).toMatchObject({ current: { visitors: 0 }, previous: { visitors: 7 } });
    const login = visitors.byEntry.find(({ entry }) => entry === "/login");
    expect(login?.stages.current).toMatchObject({ visitors: 2, signUpPage: 2 });
  });
});

describe("a tie and a deleted organization", () => {
  it("counts a person active on both platforms on their first day as the web's", async () => {
    const both = await account("2026-01-06T10:00:00Z");
    await active(both, "2026-01-06", "mobile");
    await active(both, "2026-01-06", "web");

    const numbers = await productNumbers(WINDOW, defined(), ZONE);

    expect(numbers.persons.signedUp.current).toEqual({ total: 1, web: 1, mobile: 0 });
  });

  it("never counts a deleted organization activated", async () => {
    const live = await team("2026-01-06T11:00:00Z");
    const gone = await team("2026-01-06T11:00:00Z");
    // An organization counts by a member who is no guest: each has one.
    for (const id of [live, gone])
      await join(id, await account("2026-01-06T10:00:00Z"), "2026-01-06T11:00:00Z");
    await db
      .update(organization)
      .set({ deletedAt: new Date("2026-01-08T11:00:00Z") })
      .where(sql`${organization.id} = ${gone}`);

    const numbers = await productNumbers(
      WINDOW,
      defined({
        activatedSince: activating(
          { persons: [], organizations: [live, gone] },
          { persons: [], organizations: [] },
        ),
      }),
      ZONE,
    );

    expect(numbers.organizations.activated.current).toBe(1);
  });
});

describe("a figure past the kept months", () => {
  /** Today in the reporting zone, by the database's clock. */
  const today = async () =>
    rawRows<{ day: CalendarDay }>(
      await db.execute(sql`select (timezone(${ZONE}, now()))::date::text as day`),
    )[0]?.day as CalendarDay;

  it("answers null for a period that starts before them, and the accounts still", async () => {
    const to = await today();
    const from = monthsBefore(to, LIMITS.statsKeptMonths);
    const window = statsWindowSchema.parse({ from, to });
    // An account of the previous period, its first day purged with it.
    await account(`${addDays(from, -10)}T12:00:00Z`);

    const numbers = await productNumbers(window, defined(), ZONE);

    expect(numbers.visitors.total.current).not.toBeNull();
    expect(numbers.visitors.total.previous).toBeNull();
    expect(numbers.actives.lapsed).toEqual({ current: null, previous: null });
    expect(numbers.persons.signedUp.previous).toEqual({ total: 1, web: 0, mobile: 0 });
  });

  it("answers null for a window of 2019, its accounts counted", async () => {
    await account("2019-03-05T12:00:00Z");

    const numbers = await productNumbers(
      statsWindowSchema.parse({ from: "2019-03-01", to: "2019-03-31" }),
      defined(),
      ZONE,
    );

    expect(numbers.visitors.total).toEqual({ current: null, previous: null });
    expect(numbers.actives.monthly).toEqual({ current: null, previous: null });
    expect(numbers.organizations.active).toEqual({ current: null, previous: null });
    expect(numbers.cohorts.map(({ size, retained }) => ({ size, retained }))).toEqual([
      { size: 1, retained: null },
    ]);
    expect(numbers.persons.signedUp.current.total).toBe(1);
  });
});

describe("the money", () => {
  it("has no rows with no source", async () => {
    const numbers = await productNumbers(WINDOW, defined(), ZONE);
    expect(numbers.revenue).toBeNull();
    expect(numbers.persons.trial).toBeNull();
    expect(numbers.persons.paying).toBeNull();
  });

  it("reads each source for each period, never summing two currencies", async () => {
    const numbers = await productNumbers(
      WINDOW,
      defined({
        revenueSources: [
          {
            name: "stores",
            platform: "mobile",
            answer: async (bounds) =>
              bounds.from.getTime() === new Date("2026-01-04T23:00:00Z").getTime()
                ? {
                    trialsStarted: 4,
                    paying: 3,
                    monthlyRevenue: { amountMinor: 2997, currency: "EUR" },
                  }
                : {
                    trialsStarted: 1,
                    paying: 2,
                    monthlyRevenue: { amountMinor: 1998, currency: "EUR" },
                  },
          },
          {
            name: "web",
            platform: "web",
            answer: async () => ({
              trialsStarted: 2,
              paying: 5,
              monthlyRevenue: { amountMinor: 5000, currency: "CHF" },
            }),
          },
        ],
      }),
      ZONE,
    );
    expect(numbers.persons.trial).toEqual({
      current: { total: 6, web: 2, mobile: 4 },
      previous: { total: 3, web: 2, mobile: 1 },
    });
    expect(numbers.persons.paying).toEqual({
      current: { total: 8, web: 5, mobile: 3 },
      previous: { total: 7, web: 5, mobile: 2 },
    });
    expect(
      numbers.revenue?.map(({ name, figures }) => [name, figures.current.monthlyRevenue]),
    ).toEqual([
      ["stores", { amountMinor: 2997, currency: "EUR" }],
      ["web", { amountMinor: 5000, currency: "CHF" }],
    ]);
  });
});

describe("the window", () => {
  it("spans 25 months at most, and never ends before it starts", () => {
    expect(statsWindowSchema.safeParse({ from: "2023-10-18", to: "2025-11-18" }).success).toBe(
      true,
    );
    expect(statsWindowSchema.safeParse({ from: "2023-10-17", to: "2025-11-18" }).success).toBe(
      false,
    );
    // 31 March less 25 months: the last day of February.
    expect(statsWindowSchema.safeParse({ from: "2024-02-29", to: "2026-03-31" }).success).toBe(
      true,
    );
    expect(statsWindowSchema.safeParse({ from: "2024-02-28", to: "2026-03-31" }).success).toBe(
      false,
    );
    expect(statsWindowSchema.safeParse({ from: "2026-01-02", to: "2026-01-01" }).success).toBe(
      false,
    );
    expect(statsWindowSchema.safeParse({ from: "2026-02-30", to: "2026-03-01" }).success).toBe(
      false,
    );
  });
});
