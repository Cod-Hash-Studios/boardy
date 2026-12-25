import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { DEFAULT_LOCALE } from "@app/types";
import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { eq } from "drizzle-orm";
import { broadcasts, notificationDeliveries, notifications } from "../../../src/db/schema";
import { settleDeliveries } from "../../../src/modules/notifications/queries";
import { expectFail } from "../../helpers/assertions";
import { setTestUser } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db, whileLocked } from "../../helpers/db";
import { createTestSession, insertTestUser, type TestUser } from "../../helpers/factories";
import { PATCH, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/**
 * A platform admin's broadcasts beside a second connection
 * (`../concurrency.test.ts`, which finds this file by its suffix).
 */

const app = createTestApp();

async function signedInAdmin(): Promise<TestUser> {
  const admin = await insertTestUser({ role: PLATFORM_ADMIN_ROLE });
  await setTestUser(admin, createTestSession(admin.id));
  return admin;
}

/** A draft to one person, by `admin`. */
async function draftTo(admin: TestUser, status: "draft" | "sending" = "draft") {
  const person = await insertTestUser();
  const [row] = await db
    .insert(broadcasts)
    .values({
      status,
      copy: { [DEFAULT_LOCALE]: { title: "T", body: "B" } },
      channels: ["in_app", "email"],
      targetKind: "person",
      targetUserId: person.id,
      targetPlatforms: [],
      targetLocales: [],
      createdBy: admin.id,
    })
    .returning();
  if (!row) throw new Error("a broadcast is written");
  return { broadcast: row, person };
}

const at = (revision: number) => withAuth({ headers: { "If-Match": `"${revision}"` } });

/** Two requests under one key while the admin's row is held: one does the work, the other is in flight. */
async function onceUnderOneKey(admin: TestUser, send: () => ReturnType<typeof POST>) {
  let second: Awaited<ReturnType<typeof send>> | undefined;
  const first = await whileLocked(
    (tx) => tx`select id from "user" where id = ${admin.id} for update`,
    send,
    {
      waiters: 1,
      meanwhile: async () => {
        second = await send();
      },
    },
  );
  if (!second) throw new Error("the second request is sent");
  expect(second.status).toBe(409);
  expectFail(second.json, "IDEMPOTENCY_KEY_IN_FLIGHT");
  expect(first.status).toBe(201);
}

export const BROADCASTS_CASES = {
  "POST /api/v1/admin/broadcasts": {
    name: "a second creation under a key held mid-way answers 409 in flight, and one draft is written",
    run: async () => {
      const admin = await signedInAdmin();
      const keyed = withAuth({ headers: { "Idempotency-Key": '"once"' } });
      await onceUnderOneKey(admin, () =>
        POST(
          app,
          "/api/v1/admin/broadcasts",
          {
            copy: { [DEFAULT_LOCALE]: { title: "T", body: "B" } },
            channels: ["in_app"],
            target: { kind: "everyone" },
          },
          keyed,
        ),
      );
      expect(await db.select({ id: broadcasts.id }).from(broadcasts)).toHaveLength(1);
    },
  },
  "PATCH /api/v1/admin/broadcasts/{id}": {
    name: "a change racing the schedule's move to sending reads it under the lock and is refused 409",
    run: async () => {
      const admin = await signedInAdmin();
      const { broadcast } = await draftTo(admin);
      const answer = await beside(
        (tx) =>
          tx`update broadcasts set status = 'sending', revision = revision + 1 where id = ${broadcast.id}`,
        () => PATCH(app, `/api/v1/admin/broadcasts/${broadcast.id}`, { link: "/settings" }, at(1)),
      );
      expect(answer.status).toBe(409);
      expectFail(answer.json, "BROADCAST_LOCKED");
      expect((await db.select().from(broadcasts))[0]).toMatchObject({ link: null, revision: 2 });
    },
  },
  "POST /api/v1/admin/broadcasts/{id}/schedule": {
    name: "a schedule read at the revision another change raised meanwhile is refused 412",
    run: async () => {
      const admin = await signedInAdmin();
      const { broadcast } = await draftTo(admin);
      const answer = await beside(
        (tx) =>
          tx`update broadcasts set link = '/settings', revision = revision + 1 where id = ${broadcast.id}`,
        () =>
          POST(
            app,
            `/api/v1/admin/broadcasts/${broadcast.id}/schedule`,
            { at: new Date(Date.now() + 3_600_000).toISOString() },
            at(1),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect((await db.select().from(broadcasts))[0]?.status).toBe("draft");
    },
  },
  "POST /api/v1/admin/broadcasts/{id}/cancel": {
    name: "a cancel waits for a batch holding the broadcast, skips what waits, and spares a delivery being sent",
    run: async () => {
      const admin = await signedInAdmin();
      const { broadcast, person } = await draftTo(admin, "sending");
      const [row] = await db
        .insert(notifications)
        .values({
          userId: person.id,
          type: "broadcast_sent",
          params: { broadcastId: broadcast.id },
          broadcastId: broadcast.id,
          inInbox: true,
        })
        .returning({ id: notifications.id });
      if (!row) throw new Error("a row is written");
      const future = new Date(Date.now() + 60_000);
      await db.insert(notificationDeliveries).values([
        // Leased by a drain: its send runs.
        {
          notificationId: row.id,
          channel: "email",
          priority: 2,
          status: "pending",
          leaseUntil: future,
        },
        { notificationId: row.id, channel: "in_app", priority: 2, status: "pending" },
      ]);
      const answer = await beside(
        (tx) => tx`select id from broadcasts where id = ${broadcast.id} for update`,
        () => POST(app, `/api/v1/admin/broadcasts/${broadcast.id}/cancel`, {}, at(1)),
      );
      expect(answer.status).toBe(200);
      // The drain's own settle statement writes the outcome and lifts the cancel's mark.
      const [leased] = await db
        .select({ id: notificationDeliveries.id, attempts: notificationDeliveries.attempts })
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.channel, "email"));
      if (!leased) throw new Error("the leased row stands");
      const written = await settleDeliveries(future.toISOString(), [
        { id: leased.id, attempts: leased.attempts, outcome: { status: "sent", sent: true } },
      ]);
      expect(written).toHaveLength(1);
      const deliveries = await db
        .select({
          channel: notificationDeliveries.channel,
          status: notificationDeliveries.status,
          reason: notificationDeliveries.reason,
        })
        .from(notificationDeliveries)
        .orderBy(notificationDeliveries.channel);
      // Ordered by the channels' enum: in-app, then email.
      expect(deliveries).toEqual([
        { channel: "in_app", status: "skipped", reason: "cancelled" },
        { channel: "email", status: "sent", reason: null },
      ]);
    },
  },
  "POST /api/v1/admin/broadcasts/{id}/test": {
    name: "a second test send under a key held mid-way answers 409 in flight, and one is sent",
    run: async () => {
      const admin = await signedInAdmin();
      const { broadcast } = await draftTo(admin);
      const keyed = withAuth({ headers: { "Idempotency-Key": '"test"' } });
      await onceUnderOneKey(admin, () =>
        POST(app, `/api/v1/admin/broadcasts/${broadcast.id}/test`, {}, keyed),
      );
      expect(await db.select({ id: notifications.id }).from(notifications)).toHaveLength(1);
    },
  },
} satisfies Record<WriteRouteOf<"broadcasts">, Case>;
