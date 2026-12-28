import { beforeEach, describe, expect, it } from "bun:test";
import { API_ROUTES, type RouteEntry } from "@app/types";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  devices,
  notificationDeliveries,
  notificationSettings,
  notifications,
  user,
} from "../../src/db/schema";
import { expectFail } from "../helpers/assertions";
import { clearTestUser, setTestUser } from "../helpers/auth-mock";
import { db, resetDb } from "../helpers/db";
import { createTestSession, insertTestUser, type TestUser } from "../helpers/factories";
import { DELETE, PATCH, POST, PUT, withAuth } from "../helpers/request";
import { createTestApp } from "../helpers/test-app";

/**
 * An impersonating operator never writes the person's own account.
 * `mount()` refuses every `ofPerson()` write unless `impersonationAllowed` says why.
 */
const app = createTestApp();

export function personalWrites(routes: Readonly<Record<string, RouteEntry>>): string[] {
  return Object.entries(routes)
    .filter(
      ([key, entry]) =>
        entry.tenancy === "person" && !key.startsWith("GET ") && !entry.impersonationAllowed,
    )
    .map(([key]) => key)
    .sort();
}

const DEVICE = "00000000-0000-4000-8000-0000000000d1";
const NOTIFICATION = "00000000-0000-4000-8000-0000000000e1";
const MUTATION = { headers: { "sec-fetch-site": "same-origin", "If-Match": '"1"' } };

const REQUESTS: Record<string, () => Promise<{ status: number; json: unknown }>> = {
  "PATCH /api/v1/me": () => PATCH(app, "/api/v1/me", { name: "Renamed" }, withAuth(MUTATION)),
  "POST /api/v1/onboarding": () =>
    POST(
      app,
      "/api/v1/onboarding",
      { name: "Renamed", organizationName: "Other" },
      withAuth(MUTATION),
    ),
  "POST /api/v1/start": () =>
    POST(app, "/api/v1/start", { words: "A bakery", name: "Renamed" }, withAuth(MUTATION)),
  "PATCH /api/v1/start": () => PATCH(app, "/api/v1/start", { step: "app" }, withAuth(MUTATION)),
  "DELETE /api/v1/start": () => DELETE(app, "/api/v1/start", withAuth(MUTATION)),
  "POST /api/v1/hosted-agent/sign-in": () =>
    POST(app, "/api/v1/hosted-agent/sign-in", { way: "plan" }, withAuth(MUTATION)),
  "POST /api/v1/hosted-agent/sign-in/code": () =>
    POST(app, "/api/v1/hosted-agent/sign-in/code", { code: "a#b" }, withAuth(MUTATION)),
  "DELETE /api/v1/hosted-agent": () => DELETE(app, "/api/v1/hosted-agent", withAuth(MUTATION)),
  "POST /api/v1/hosted-agent/runs": () =>
    POST(
      app,
      "/api/v1/hosted-agent/runs",
      { organizationId: "o", boardId: DEVICE, words: "Draw", links: [] },
      withAuth(MUTATION),
    ),
  "DELETE /api/v1/hosted-agent/runs/{id}": () =>
    DELETE(app, `/api/v1/hosted-agent/runs/${DEVICE}`, withAuth(MUTATION)),
  // SHR-13: an operator acting as someone never asks a board's team to let them in.
  "POST /api/v1/edit-requests": () =>
    POST(app, "/api/v1/edit-requests", { token: "t".repeat(32) }, withAuth(MUTATION)),
  "POST /api/v1/notifications/read": () =>
    POST(app, "/api/v1/notifications/read", { all: true }, withAuth()),
  "POST /api/v1/notifications/{id}/opened": () =>
    POST(app, `/api/v1/notifications/${NOTIFICATION}/opened`, { channel: "in_app" }, withAuth()),
  "POST /api/v1/notifications/{id}/delivered": () =>
    POST(
      app,
      `/api/v1/notifications/${NOTIFICATION}/delivered`,
      { installationId: DEVICE },
      withAuth(),
    ),
  "PATCH /api/v1/notifications/preferences": () =>
    PATCH(
      app,
      "/api/v1/notifications/preferences",
      { timeZone: "Europe/Paris" },
      withAuth(MUTATION),
    ),
  "PUT /api/v1/devices/{installationId}": () =>
    PUT(
      app,
      `/api/v1/devices/${DEVICE}`,
      { fid: "fid-operator", platform: "ios", appVersion: "1.0.0" },
      withAuth(),
    ),
  "DELETE /api/v1/devices/{installationId}": () =>
    DELETE(app, `/api/v1/devices/${DEVICE}`, withAuth(MUTATION)),
};

describe("a person's own writes refuse an operator acting as them", () => {
  let operator: TestUser;
  let person: TestUser;
  beforeEach(async () => {
    await resetDb();
    clearTestUser();
    operator = await insertTestUser({ role: "admin" });
    person = await insertTestUser();
    await setTestUser(person, createTestSession(person.id, { impersonatedBy: operator.id }));
    // Seeded so a write made before its refusal shows.
    await db.insert(notifications).values({
      id: NOTIFICATION,
      userId: person.id,
      type: "probe_happened",
      params: { subjectId: "00000000-0000-4000-8000-000000000002", label: "Kept" },
      inInbox: true,
    });
    const [device] = await db
      .insert(devices)
      .values({ userId: person.id, installationId: DEVICE, fid: "fid-person", platform: "ios" })
      .returning({ id: devices.id });
    await db.insert(notificationDeliveries).values({
      notificationId: NOTIFICATION,
      channel: "push",
      priority: 1,
      status: "sent",
      deviceId: device?.id ?? null,
      platform: "ios",
    });
    await db.insert(notificationSettings).values({ userId: person.id, timeZone: "Asia/Tokyo" });
  });

  const state = async () => ({
    name: (await db.select({ name: user.name }).from(user).where(eq(user.id, person.id)))[0]?.name,
    readAt: (await db.select({ readAt: notifications.readAt }).from(notifications))[0]?.readAt,
    delivery: (
      await db.select({ status: notificationDeliveries.status }).from(notificationDeliveries)
    )[0]?.status,
    zone: (await db.select({ zone: notificationSettings.timeZone }).from(notificationSettings))[0]
      ?.zone,
    devices: await db.select({ fid: devices.fid, userId: devices.userId }).from(devices),
  });

  it("sends every write of a person's own rows", () => {
    expect(personalWrites(API_ROUTES).length).toBeGreaterThan(0);
    expect(personalWrites(API_ROUTES)).toEqual(Object.keys(REQUESTS).sort());
  });

  for (const key of Object.keys(REQUESTS))
    it(`${key} refuses an impersonated session`, async () => {
      const send = REQUESTS[key];
      if (!send) throw new Error(`${key}: no request`);
      const before = await state();
      const answer = await send();
      expect(answer.status).toBe(403);
      expectFail(answer.json, "FORBIDDEN");
      expect(await state()).toEqual(before);
    });

  it("asks a refusal of every person's write a module adds, none of a read, an organization's or one allowed", () => {
    const routes: Record<string, RouteEntry> = {
      "POST /api/v1/planted/mine": { status: 204, tenancy: "person" },
      "POST /api/v1/planted/support": {
        status: 204,
        tenancy: "person",
        impersonationAllowed: "an operator files the person's support request as them",
      },
      "GET /api/v1/planted/mine": { status: 200, data: z.object({}), tenancy: "person" },
      "POST /api/v1/planted": { status: 201, data: z.object({}), tenancy: "organization" },
    };
    expect(personalWrites(routes)).toEqual(["POST /api/v1/planted/mine"]);
  });
});
