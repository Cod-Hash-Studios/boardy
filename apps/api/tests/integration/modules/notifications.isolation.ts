import { eq } from "drizzle-orm";
import { devices, notificationDeliveries, notifications } from "../../../src/db/schema";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { createTestSession, insertTestUser, type TestUser } from "../../helpers/factories";
import type { IsolationSuite, Sender } from "../../helpers/isolation";
import { PROBE_TYPE } from "../../helpers/notifications";
import { POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** A notification and its push are the person's own rows, named by an id the caller sends. */
const app = createTestApp();

interface World {
  owner: TestUser;
  other: TestUser;
  notificationId: string;
  installationId: string;
}

async function as(world: World, sender: Sender) {
  const person = sender === "insider" ? world.owner : world.other;
  await setTestUser(person, createTestSession(person.id));
}

const readAt = async (world: World) =>
  (
    await db
      .select({ readAt: notifications.readAt })
      .from(notifications)
      .where(eq(notifications.id, world.notificationId))
  )[0]?.readAt?.getTime() ?? null;

export const notificationsIsolation: IsolationSuite<World> = {
  module: "notifications",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const owner = await insertTestUser();
    const other = await insertTestUser();
    const [row] = await db
      .insert(notifications)
      .values({
        userId: owner.id,
        type: PROBE_TYPE,
        params: { subjectId: "00000000-0000-4000-8000-000000000002", label: "Kept" },
        inInbox: true,
      })
      .returning({ id: notifications.id });
    const installationId = crypto.randomUUID();
    const [device] = await db
      .insert(devices)
      .values({ userId: owner.id, installationId, fid: "fid-owner", platform: "ios" })
      .returning({ id: devices.id });
    await db.insert(notificationDeliveries).values({
      notificationId: row?.id ?? "",
      channel: "push",
      priority: 1,
      status: "sent",
      deviceId: device?.id ?? null,
      platform: "ios",
    });
    return { owner, other, notificationId: row?.id ?? "", installationId };
  },
  cases: [
    {
      operation: "POST /api/v1/notifications/read",
      async send(world, sender) {
        await as(world, sender);
        return POST(app, "/api/v1/notifications/read", { ids: [world.notificationId] }, withAuth());
      },
      expect: { confines: true },
      state: readAt,
    },
    {
      operation: "POST /api/v1/notifications/{id}/opened",
      async send(world, sender) {
        await as(world, sender);
        return POST(
          app,
          `/api/v1/notifications/${world.notificationId}/opened`,
          { channel: "in_app" },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "NOTIFICATION_NOT_FOUND" } },
      state: readAt,
    },
    {
      operation: "POST /api/v1/notifications/{id}/delivered",
      async send(world, sender) {
        await as(world, sender);
        return POST(
          app,
          `/api/v1/notifications/${world.notificationId}/delivered`,
          { installationId: world.installationId },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "NOTIFICATION_NOT_FOUND" } },
      state: async (world) =>
        (
          await db
            .select({ status: notificationDeliveries.status })
            .from(notificationDeliveries)
            .where(eq(notificationDeliveries.notificationId, world.notificationId))
        )[0]?.status,
    },
  ],
};
