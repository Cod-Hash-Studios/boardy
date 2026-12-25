import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { eq } from "drizzle-orm";
import { signStandardWebhook } from "../../../src/common/signatures";
import { env } from "../../../src/config/env";
import {
  devices,
  notificationDeliveries,
  notificationPreferences,
  notificationSettings,
  notifications,
} from "../../../src/db/schema";
import { unsubscribeToken } from "../../../src/modules/notifications/unsubscribe";
import { expectFail } from "../../helpers/assertions";
import { setTestUser } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db, whileLocked } from "../../helpers/db";
import { createTestSession, insertTestOrganization, insertTestUser } from "../../helpers/factories";
import { DELETE, PATCH, POST, PUT, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/**
 * The notification writes beside a second connection, in their own file so
 * each stays under 800 lines. `../concurrency.test.ts` finds it by its suffix.
 */

const app = createTestApp();

/** A person signed in to an organization of theirs. */
async function signedInAuthor() {
  const author = await insertTestUser();
  const org = await insertTestOrganization(author.id);
  await setTestUser(author, createTestSession(author.id, { activeOrganizationId: org.id }));
  return { author, org };
}

export const NOTIFICATIONS_CASES = {
  "PATCH /api/v1/notifications/preferences": {
    name: "a change of choices read at the revision another raised meanwhile is refused 412",
    run: async () => {
      const { author } = await signedInAuthor();
      await db.insert(notificationSettings).values({ userId: author.id });
      const answer = await beside(
        (tx) =>
          tx`update notification_settings set time_zone = 'UTC', revision = revision + 1 where user_id = ${author.id}`,
        () =>
          PATCH(
            app,
            "/api/v1/notifications/preferences",
            { timeZone: "Europe/Paris" },
            withAuth({ headers: { "If-Match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(
        (
          await db
            .select()
            .from(notificationSettings)
            .where(eq(notificationSettings.userId, author.id))
        )[0],
      ).toMatchObject({ timeZone: "UTC", revision: 2 });
    },
  },
  "POST /api/v1/notifications/read": {
    name: "marking read a row another marked meanwhile keeps the time it was first read",
    run: async () => {
      const { author } = await signedInAuthor();
      const [row] = await db
        .insert(notifications)
        .values({ userId: author.id, type: "item_archived", params: {}, inInbox: true })
        .returning();
      const answer = await whileLocked(
        (tx) => tx`select id from notifications where id = ${row?.id ?? ""} for update`,
        () => POST(app, "/api/v1/notifications/read", { ids: [row?.id] }, withAuth()),
        {
          waiters: 1,
          meanwhile: (tx) =>
            tx`update notifications set read_at = '2026-01-01T00:00:00Z' where id = ${row?.id ?? ""}`,
        },
      );
      expect(answer.status).toBe(204);
      const [after] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.id, row?.id ?? ""));
      expect(after?.readAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    },
  },
  "POST /api/v1/notifications/{id}/opened": {
    name: "opening a row deleted meanwhile waits on it, then answers 404",
    run: async () => {
      const { author } = await signedInAuthor();
      const [row] = await db
        .insert(notifications)
        .values({ userId: author.id, type: "item_archived", params: {}, inInbox: true })
        .returning();
      const id = row?.id ?? "";
      const answer = await whileLocked(
        (tx) => tx`select id from notifications where id = ${id} for update`,
        () => POST(app, `/api/v1/notifications/${id}/opened`, { channel: "in_app" }, withAuth()),
        { waiters: 1, meanwhile: (tx) => tx`delete from notifications where id = ${id}` },
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "NOTIFICATION_NOT_FOUND");
    },
  },
  "POST /api/v1/public/notifications/unsubscribe": {
    // It locks the settings, so a concurrent change is waited out, never written over.
    name: "a one-click unsubscribe beside a change of the person's choices raises the revision past it",
    run: async () => {
      const person = await insertTestUser();
      await db.insert(notificationSettings).values({ userId: person.id });
      const token = unsubscribeToken(
        person.id,
        "item_archived",
        env.NOTIFICATIONS_UNSUBSCRIBE_SECRET ?? "",
      );
      const answer = await whileLocked(
        (tx) =>
          tx`select user_id from notification_settings where user_id = ${person.id} for update`,
        async () =>
          app.request(
            `http://localhost/api/v1/public/notifications/unsubscribe?token=${encodeURIComponent(token)}`,
            {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: "List-Unsubscribe=One-Click",
            },
          ),
        {
          waiters: 1,
          meanwhile: (tx) =>
            tx`update notification_settings set revision = revision + 1 where user_id = ${person.id}`,
        },
      );
      expect(answer.status).toBe(204);
      const [settings] = await db
        .select({ revision: notificationSettings.revision })
        .from(notificationSettings)
        .where(eq(notificationSettings.userId, person.id));
      expect(settings?.revision).toBe(3);
    },
  },
  "POST /api/v1/webhooks/resend": {
    // A check before the insert would see nothing and move the row twice.
    name: "an event beside one of the same id still in its transaction changes nothing",
    run: async () => {
      const person = await insertTestUser();
      const [row] = await db
        .insert(notifications)
        .values({ userId: person.id, type: "item_archived", params: {}, inInbox: true })
        .returning({ id: notifications.id });
      await db.insert(notificationDeliveries).values({
        notificationId: row?.id ?? "",
        channel: "email",
        priority: 1,
        status: "sent",
        providerRef: "email_held",
      });
      const at = Math.floor(Date.now() / 1000);
      const body = JSON.stringify({ type: "email.complained", data: { email_id: "email_held" } });
      const secret = env.RESEND_WEBHOOK_SECRET ?? "";
      const answer = await whileLocked(
        (tx) =>
          tx`insert into notification_email_events (id, type) values ('msg_held', 'complained')`,
        async () =>
          app.request("http://localhost/api/v1/webhooks/resend", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "svix-id": "msg_held",
              "svix-timestamp": String(at),
              "svix-signature": signStandardWebhook(secret, {
                id: "msg_held",
                timestamp: at,
                body,
              }),
            },
            body,
          }),
        { waiters: 1 },
      );
      expect(answer.status).toBe(204);
      const [after] = await db
        .select({ status: notificationDeliveries.status })
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.providerRef, "email_held"));
      expect(after?.status).toBe("sent");
      expect(await db.select().from(notificationPreferences)).toEqual([]);
    },
  },
  "POST /api/v1/notifications/{id}/delivered": {
    name: "a receipt for a row deleted meanwhile waits on it, then answers 404",
    run: async () => {
      const { author } = await signedInAuthor();
      const [row] = await db
        .insert(notifications)
        .values({ userId: author.id, type: "item_archived", params: {}, inInbox: true })
        .returning();
      const id = row?.id ?? "";
      const answer = await whileLocked(
        (tx) => tx`select id from notifications where id = ${id} for update`,
        () =>
          POST(
            app,
            `/api/v1/notifications/${id}/delivered`,
            { installationId: crypto.randomUUID() },
            withAuth(),
          ),
        { waiters: 1, meanwhile: (tx) => tx`delete from notifications where id = ${id}` },
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "NOTIFICATION_NOT_FOUND");
    },
  },
  "PUT /api/v1/devices/{installationId}": {
    name: "an upload of an installation another holds waits on it, then writes its own address",
    run: async () => {
      const { author } = await signedInAuthor();
      const installationId = crypto.randomUUID();
      await db
        .insert(devices)
        .values({ userId: author.id, installationId, fid: "before", platform: "ios" });
      const answer = await whileLocked(
        (tx) => tx`select id from devices where installation_id = ${installationId} for update`,
        () =>
          PUT(
            app,
            `/api/v1/devices/${installationId}`,
            { fid: "after", platform: "ios" },
            withAuth(),
          ),
        {
          waiters: 1,
          meanwhile: (tx) =>
            tx`update devices set app_version = 'held' where installation_id = ${installationId}`,
        },
      );
      expect(answer.status).toBe(200);
      expect(await db.select().from(devices)).toEqual([
        expect.objectContaining({ fid: "after", appVersion: null }),
      ]);
    },
  },
  "DELETE /api/v1/devices/{installationId}": {
    name: "a removal of a device another holds waits on it, then deletes it",
    run: async () => {
      const { author } = await signedInAuthor();
      const installationId = crypto.randomUUID();
      await db
        .insert(devices)
        .values({ userId: author.id, installationId, fid: "held", platform: "web" });
      const answer = await whileLocked(
        (tx) => tx`select id from devices where installation_id = ${installationId} for update`,
        () =>
          DELETE(
            app,
            `/api/v1/devices/${installationId}`,
            withAuth({ headers: { "sec-fetch-site": "same-origin" } }),
          ),
        {
          waiters: 1,
          meanwhile: (tx) =>
            tx`update devices set last_seen_at = now() where installation_id = ${installationId}`,
        },
      );
      expect(answer.status).toBe(204);
      expect(await db.select().from(devices)).toEqual([]);
    },
  },
} satisfies Record<WriteRouteOf<"notifications">, Case>;
