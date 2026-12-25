import { beforeEach, describe, expect, it } from "bun:test";
import { API_ROUTES, type CalendarDay, type RouteEntry } from "@app/types";
import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { addDays } from "@app/utils/calendar";
import { z } from "zod";
import { createApp } from "../../../src/app";
import { env } from "../../../src/config/env";
import { devices, statsActivityDays } from "../../../src/db/schema";
import { reportingToday } from "../../../src/modules/stats/queries/numbers";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { createTestSession, insertTestOrganization, insertTestUser } from "../../helpers/factories";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/**
 * Adding a guest twin changes no figure counted from person or organization
 * rows, unless the read says why it counts guests. Read through the routes,
 * so a product's `activatedSince` hook is held too.
 */
const app = createTestApp();
const KEY = "monitor-stats-test-key-00000000000000000000";
const monitor = createApp({ logger: false, statsKey: KEY });

type Stance = "excluded" | { counted: string };

/** Each platform read, `GET` and `forPlatformAdmin()`, with how it treats a guest. */
const GUEST_STANCE: Record<string, Stance> = {
  "GET /api/v1/admin/stats": "excluded",
  "GET /api/v1/admin/broadcast-audience": "excluded",
  "GET /api/v1/admin/broadcast-segments": { counted: "names the product's segments, no figure" },
  "GET /api/v1/admin/broadcasts": { counted: "lists the broadcasts an operator wrote, no person" },
  "GET /api/v1/admin/broadcasts/{id}": {
    counted: "one broadcast: its recipients were reached through reachable(), the audience's",
  },
  "GET /api/v1/admin/broadcasts/{id}/preview": { counted: "one broadcast's words, no person" },
};

/** The platform reads of `routes`, which `GUEST_STANCE` must hold each once. */
export function platformReads(routes: Readonly<Record<string, RouteEntry>>): string[] {
  return Object.entries(routes)
    .filter(([key, entry]) => entry.tenancy === "platform" && key.startsWith("GET "))
    .map(([key]) => key)
    .sort();
}

/** By the database's clock, as `reportingToday()` reads it: the process's can differ across midnight. */
let reportedToday = "" as CalendarDay;
beforeEach(async () => {
  reportedToday = (await reportingToday(env.STATS_TIME_ZONE)) as CalendarDay;
});
const today = () => reportedToday;

/** Every figure the reads with no guest in them answer, each by its name. */
async function figures(): Promise<Record<string, unknown>> {
  const query = { from: addDays(today(), -6), to: today() };
  const stats = await GET<{ data: unknown }>(app, "/api/v1/admin/stats", withAuth({ query }));
  const audience = await GET<{ data: unknown }>(
    app,
    "/api/v1/admin/broadcast-audience",
    withAuth({ query: { kind: "everyone" } }),
  );
  const internal = await monitor.request("http://localhost/internal/stats?window_hours=24", {
    headers: { "x-monitor-key": KEY },
  });
  expect([stats.status, audience.status, internal.status]).toEqual([200, 200, 200]);
  // The window ends at the database's clock, read anew by each call.
  const { window: _window, ...counts } = (await internal.json()) as Record<string, unknown>;
  return {
    "GET /api/v1/admin/stats": stats.json.data,
    "GET /api/v1/admin/broadcast-audience": audience.json.data,
    "GET /internal/stats": counts,
  };
}

const active = (personId: string, day = today()) =>
  db.insert(statsActivityDays).values({ personId, day, platform: "web" });

/** Two persons, one organization each, both active today. */
async function world(): Promise<void> {
  for (const _ of [1, 2]) {
    const person = await insertTestUser();
    await insertTestOrganization(person.id);
    await active(person.id);
  }
}

/** A guest that did what a person did: opened an organization, used the product, kept a device. */
async function guestTwin(): Promise<void> {
  const guest = await insertTestUser({ isAnonymous: true, emailVerified: false });
  await insertTestOrganization(guest.id);
  await active(guest.id);
  await db.insert(devices).values({
    userId: guest.id,
    installationId: crypto.randomUUID(),
    fid: "fid-guest",
    platform: "android",
  });
}

describe("a guest changes no figure counted from person or organization rows", () => {
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    const admin = await insertTestUser({ role: PLATFORM_ADMIN_ROLE });
    await setTestUser(admin, createTestSession(admin.id));
  });

  it("holds a stance for every platform read", () => {
    expect(platformReads(API_ROUTES).length).toBeGreaterThan(0);
    expect(platformReads(API_ROUTES)).toEqual(Object.keys(GUEST_STANCE).sort());
  });

  it("asks a stance of a platform read a module adds, and of none else", () => {
    const routes: Record<string, RouteEntry> = {
      "GET /api/v1/admin/planted": { status: 200, data: z.object({}), tenancy: "platform" },
      "POST /api/v1/admin/planted": { status: 201, data: z.object({}), tenancy: "platform" },
      "GET /api/v1/planted": { status: 200, data: z.object({}), tenancy: "organization" },
    };
    expect(platformReads(routes)).toEqual(["GET /api/v1/admin/planted"]);
  });

  it("answers every excluded read the same with a guest twin as without", async () => {
    await world();
    const without = await figures();
    await guestTwin();
    expect(await figures()).toEqual(without);
  });

  it("tells a read that counts a guest from one that does not", async () => {
    // The control: the world is seen, so a read answering nothing would not pass.
    await world();
    const before = await figures();
    await insertTestUser();
    expect(await figures()).not.toEqual(before);
  });
});
