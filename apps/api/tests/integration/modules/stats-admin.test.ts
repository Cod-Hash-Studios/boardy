import { beforeEach, describe, expect, it } from "bun:test";
import { type ApiError, type CalendarDay, LIMITS } from "@app/types";
import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { statsNumbersSchema } from "@app/types/modules/stats/dto";
import { addDays } from "@app/utils/calendar";
import { DAY } from "@app/utils/time";
import { env } from "../../../src/config/env";
import { reportingToday } from "../../../src/modules/stats/queries/numbers";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { resetDb } from "../../helpers/db";
import {
  createTestSession,
  insertTestOrganization,
  insertTestUser,
  type TestUser,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { securityEventsDuring } from "../../helpers/logs";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";
import { statsAdminIsolation } from "./stats-admin.isolation";

/** `forPlatformAdmin()` answers anyone else the 404 of a path nothing serves. */
const app = createTestApp();

/** By the database's clock, as `reportingToday()` reads it: the process's can differ across midnight. */
let reportedToday = "" as CalendarDay;
beforeEach(async () => {
  reportedToday = (await reportingToday(env.STATS_TIME_ZONE)) as CalendarDay;
});
const today = () => reportedToday;
const window = () => ({ from: addDays(today(), -6), to: today() });

/** What a refusal says, less what names its occurrence. */
const said = ({ requestId: _id, instance: _instance, ...rest }: ApiError) => rest;

/** The answer to a path nothing serves, the refusal every outsider must meet. */
async function unknownPath(): Promise<Omit<ApiError, "requestId" | "instance">> {
  const { status, json } = await GET<ApiError>(app, "/api/v1/admin/nothing-here", withAuth());
  expect(status).toBe(404);
  return said(json);
}

const admin = () => insertTestUser({ role: PLATFORM_ADMIN_ROLE });

async function signIn(user: TestUser, session: Parameters<typeof createTestSession>[1] = {}) {
  await setTestUser(user, createTestSession(user.id, session));
}

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

describe("GET /api/v1/admin/stats, refused", () => {
  const refusals: [string, () => Promise<void>][] = [
    ["anyone signed out", async () => undefined],
    ["a person outside any organization", async () => signIn(await insertTestUser())],
    [
      "an owner",
      async () => {
        const owner = await insertTestUser();
        const org = await insertTestOrganization(owner.id, "owner");
        await signIn(owner, { activeOrganizationId: org.id });
      },
    ],
    [
      "a suspended platform admin",
      async () => signIn(await insertTestUser({ role: PLATFORM_ADMIN_ROLE, banned: true })),
    ],
    [
      "a platform admin's session past its lifetime",
      async () =>
        signIn(await admin(), {
          createdAt: new Date(Date.now() - (LIMITS.sessionMaxDays + 1) * DAY),
        }),
    ],
    [
      "an operator acting as a platform admin",
      async () => signIn(await admin(), { impersonatedBy: (await admin()).id }),
    ],
  ];
  for (const [who, arrange] of refusals) {
    it(`answers ${who} as a path nothing serves`, async () => {
      await arrange();
      const { status, json } = await GET<ApiError>(
        app,
        "/api/v1/admin/stats",
        withAuth({ query: window() }),
      );
      expect(status).toBe(404);
      expectFail(json, "NOT_FOUND");
      expect(said(json)).toEqual(await unknownPath());
    });
  }
});

describe("GET /api/v1/admin/stats, for a platform admin", () => {
  it("answers the window's numbers across every organization", async () => {
    const alice = await insertTestUser();
    await insertTestOrganization(alice.id);
    const bob = await insertTestUser();
    await insertTestOrganization(bob.id);
    await signIn(await admin());
    const { status, json } = await GET<{ data: unknown }>(
      app,
      "/api/v1/admin/stats",
      withAuth({ query: window() }),
    );
    expect(status).toBe(200);
    expectSuccess(json);
    const numbers = statsNumbersSchema.parse(json.data);
    expect(numbers.window).toMatchObject({ ...window(), zone: env.STATS_TIME_ZONE });
    // Alice, Bob and the admin, each an account of today's.
    expect(numbers.persons.signedUp.current.total).toBe(3);
    expect(numbers.organizations.created.current).toBe(2);
    expect(numbers.revenue).toBeNull();
  });

  it("refuses a window whose first day comes after its last", async () => {
    await signIn(await admin());
    const { status, json } = await GET<ApiError>(
      app,
      "/api/v1/admin/stats",
      withAuth({ query: { from: today(), to: addDays(today(), -1) } }),
    );
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
  });

  it("refuses a window past the months kept", async () => {
    await signIn(await admin());
    const { status, json } = await GET<ApiError>(
      app,
      "/api/v1/admin/stats",
      withAuth({ query: { from: addDays(today(), -800), to: today() } }),
    );
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
  });
});

describe("GET /api/v1/admin/stats, its window by the reporting zone's day", () => {
  it("answers, with no window named, the 30 days ending today in the reporting zone, whatever the request's", async () => {
    await signIn(await admin());
    const { status, json } = await GET<{ data: unknown }>(
      app,
      "/api/v1/admin/stats",
      // A browser far from the reporting zone: its day is not the one counted.
      withAuth({ headers: { "accept-language": "en", "x-time-zone": "Pacific/Kiritimati" } }),
    );
    expect(status).toBe(200);
    const { window: answered } = statsNumbersSchema.parse(json.data);
    expect({ from: answered.from, to: answered.to }).toEqual({
      from: addDays(today(), -29),
      to: today(),
    });
  });

  it("refuses a window ending tomorrow in the reporting zone", async () => {
    await signIn(await admin());
    const { status, json } = await GET<ApiError>(
      app,
      "/api/v1/admin/stats",
      withAuth({ query: { from: today(), to: addDays(today(), 1) } }),
    );
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
    expect(json.issues?.[0]?.pointer).toBe("/to");
  });
});

describe("GET /api/v1/admin/stats, a refused session", () => {
  it("records the refusal as a security event, as auth does", async () => {
    const suspended = await insertTestUser({ role: PLATFORM_ADMIN_ROLE, banned: true });
    await signIn(suspended);
    const { events } = await securityEventsDuring(async () => {
      const { status } = await GET(app, "/api/v1/admin/stats", withAuth({ query: window() }));
      expect(status).toBe(404);
    });
    expect(events).toEqual([
      expect.objectContaining({
        event: "auth.refused",
        userId: suspended.id,
        path: "/api/v1/admin/stats",
        code: "ACCOUNT_BANNED",
      }),
    ]);
  });
});

describeIsolation(statsAdminIsolation);
