import { beforeEach, describe, expect, it } from "bun:test";
import { LIMITS } from "@app/types";
import { dayIn } from "@app/utils/calendar";
import { HOUR } from "@app/utils/time";
import { createApp } from "../../../src/app";
import { statsActivityDays } from "../../../src/db/schema";
import {
  activatedNobody,
  type MonitorStats,
  monitorStats,
  monitorWindowSchema,
  type RevenueSource,
  type StatsDefinitions,
} from "../../../src/modules/stats";
import { checkStats } from "../../../src/modules/stats/boot";
import { expectFail } from "../../helpers/assertions";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestUser } from "../../helpers/factories";

/** the monitor' contract: its own key, a window of hours ending at the database's clock, counts alone. */
const KEY = "monitor-stats-test-key-00000000000000000000";
const ZONE = "Europe/Paris";
const withKey = createApp({ logger: false, statsKey: KEY });
const withoutKey = createApp({ logger: false, statsKey: null });

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "PROPFIND"];

/** What a client can tell of an answer: its status, its headers but the request's id, its code. */
async function answerOf(app: typeof withKey, method: string, headers: Record<string, string>) {
  const response = await app.request("http://localhost/internal/stats?window_hours=3", {
    method,
    headers,
  });
  const text = await response.text();
  const body = text === "" ? null : (JSON.parse(text) as { code?: string });
  const shown = [...response.headers.entries()]
    .filter(([name]) => name !== "x-request-id")
    .sort(([a], [b]) => a.localeCompare(b));
  return { status: response.status, headers: shown, code: body?.code ?? null };
}

async function statsOf(query: string) {
  return withKey.request(`http://localhost/internal/stats${query}`, {
    headers: { "x-monitor-key": KEY },
  });
}

/** The definitions of a product that defines nothing but what a test gives. */
const defined = (given: Partial<StatsDefinitions> = {}): StatsDefinitions => ({
  activatedSince: activatedNobody,
  onboardingSteps: [],
  revenueSources: [],
  ...given,
});

const source = (name: string, trialsStarted: number, paying: number, amountMinor: number) =>
  ({
    name,
    platform: "web",
    answer: async () => ({
      trialsStarted,
      paying,
      monthlyRevenue: { amountMinor, currency: "EUR" },
    }),
  }) satisfies RevenueSource;

const hours = (window_hours: number) =>
  monitorWindowSchema.parse({ window_hours: String(window_hours) });

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

describe("the internal routes' guard", () => {
  const refusals: [string, Record<string, string>][] = [
    ["no key", {}],
    ["a wrong key of the same length", { "x-monitor-key": "x".repeat(KEY.length) }],
    ["a key of another length", { "x-monitor-key": `${KEY}0` }],
    ["the key as a bearer alone", { authorization: `Bearer ${KEY}` }],
    ["the key in the metrics' header", { "x-monitor-token": KEY }],
  ];

  for (const method of METHODS) {
    for (const [what, headers] of refusals) {
      it(`answers ${method} with ${what} as the API answers a path it does not serve`, async () => {
        const unknown = await answerOf(withoutKey, method, headers);
        expect(unknown.status).toBe(404);
        expect(await answerOf(withKey, method, headers)).toEqual(unknown);
      });
    }

    it(`answers ${method} with the key 404 when MONITOR_STATS_KEY is unset`, async () => {
      const answer = await answerOf(withoutKey, method, { "x-monitor-key": KEY });
      expect(answer.status).toBe(404);
      expect(answer.headers.some(([name]) => name === "allow")).toBe(false);
    });
  }

  it("answers another method than GET with the key as a path it does not serve", async () => {
    const headers = { "x-monitor-key": KEY };
    expect(await answerOf(withKey, "POST", headers)).toEqual(
      await answerOf(withoutKey, "POST", headers),
    );
  });
});

describe("the answer", () => {
  it("holds counts alone over the window ending at the database's clock", async () => {
    const recent = await insertTestUser({
      name: "Recent Person",
      email: "recent@example.com",
      createdAt: new Date(Date.now() - HOUR),
    });
    const older = await insertTestUser({
      name: "Older Person",
      email: "older@example.com",
      createdAt: new Date(Date.now() - 5 * HOUR),
    });
    await db.insert(statsActivityDays).values([
      { personId: recent.id, day: dayIn(new Date(), ZONE), platform: "web" },
      {
        personId: older.id,
        day: dayIn(new Date(Date.now() - 10 * 24 * HOUR), ZONE),
        platform: "web",
      },
    ]);

    const response = await statsOf("?window_hours=3");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    const body = JSON.parse(text) as MonitorStats;
    expect(body.window.hours).toBe(3);
    expect(new Date(body.window.to).getTime() - new Date(body.window.from).getTime()).toBe(
      3 * HOUR,
    );
    expect(Math.abs(new Date(body.window.to).getTime() - Date.now())).toBeLessThan(HOUR);
    // No source of money: neither trials, nor paying, nor revenue.
    expect(body.metrics).toEqual({ signups: 1, active_users: 1, activated: 0 });
    for (const person of [recent, older])
      for (const field of [person.id, person.name, person.email]) expect(text).not.toContain(field);
  });

  it("asks three hours when the monitor names none", async () => {
    const response = await statsOf("");
    expect(response.status).toBe(200);
    expect(((await response.json()) as MonitorStats).window.hours).toBe(3);
  });

  it("refuses a window past 90 days, or none, and takes 90 days", async () => {
    expect(LIMITS.statsMonitorWindowHours).toBe(2160);
    for (const given of ["2161", "0", "-1", "1.5", "abc", "", "1e3", "0x10", "%203%20"]) {
      const response = await statsOf(`?window_hours=${given}`);
      expect(response.status).toBe(400);
      const json = await response.json();
      expectFail(json, "VALIDATION_ERROR");
      expect((json as { issues: { in: string; pointer: string }[] }).issues).toEqual([
        expect.objectContaining({ in: "query", pointer: "/window_hours" }),
      ]);
    }
    const widest = await statsOf("?window_hours=2160");
    expect(widest.status).toBe(200);
    expect(((await widest.json()) as MonitorStats).window.hours).toBe(2160);
  });

  it("counts each person activated within the window once", async () => {
    // Accounts no guest holds, since a guest is counted in no figure.
    const a = (await insertTestUser()).id;
    const b = (await insertTestUser()).id;
    const seen: { from: Date; to: Date }[] = [];
    const answer = await monitorStats(
      hours(24),
      defined({
        activatedSince: async (bounds) => {
          seen.push(bounds);
          return { persons: [a, a, b], organizations: [] };
        },
      }),
      ZONE,
    );
    expect(answer.metrics.activated).toBe(2);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.to.getTime()).toBe(new Date(answer.window.to).getTime());
    expect(seen[0]?.from.getTime()).toBe(new Date(answer.window.from).getTime());
  });
});

describe("the money", () => {
  it("answers one source's trials, paying and monthly revenue as mrr", async () => {
    const answer = await monitorStats(
      hours(3),
      defined({ revenueSources: [source("Stripe", 2, 7, 4990)] }),
      ZONE,
    );
    expect(answer.metrics).toEqual({
      signups: 0,
      active_users: 0,
      activated: 0,
      trials_started: 2,
      paying: 7,
      mrr: { value: 4990, label: "MRR (EUR, minor unit)" },
    });
  });

  it("never adds two sources' money: one mrr each, the persons summed", async () => {
    const answer = await monitorStats(
      hours(3),
      defined({
        revenueSources: [source("Stripe", 2, 7, 4990), source("App Stores", 1, 3, 1500)],
      }),
      ZONE,
    );
    expect(answer.metrics).toEqual({
      signups: 0,
      active_users: 0,
      activated: 0,
      trials_started: 3,
      paying: 10,
      mrr_stripe: { value: 4990, label: "MRR (EUR, minor unit)" },
      mrr_app_stores: { value: 1500, label: "MRR (EUR, minor unit)" },
    });
  });
});

describe("the sources' keys, refused at boot", () => {
  it("refuses two sources whose names give one key, naming both", () => {
    expect(() => checkStats([source("Stripe", 0, 0, 0), source("stripe", 0, 0, 0)])).toThrow(
      /"Stripe" and "stripe" both give mrr_stripe/,
    );
  });

  it("refuses a source whose name gives no key beside another, naming it", () => {
    expect(() => checkStats([source("Économie", 0, 0, 0), source("€€", 0, 0, 0)])).toThrow(
      /"€€" gives no key/,
    );
  });

  it("takes one source whatever its name, and distinct keys", () => {
    expect(() => checkStats([source("€€", 0, 0, 0)])).not.toThrow();
    expect(() =>
      checkStats([source("Stripe", 0, 0, 0), source("App Stores", 0, 0, 0)]),
    ).not.toThrow();
  });
});
