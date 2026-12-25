import { DEFAULT_LOCALE } from "@app/types";
import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { eq } from "drizzle-orm";
import { broadcasts, notifications } from "../../../src/db/schema";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import { deliverNotificationJob } from "../../../src/modules/notifications";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import {
  createTestSession,
  insertTestOrganization,
  insertTestUser,
  type TestOrganization,
  type TestUser,
} from "../../helpers/factories";
import type { Answer, IsolationCase, IsolationSuite, Sender } from "../../helpers/isolation";
import { GET, PATCH, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface BroadcastWorld {
  alice: TestUser;
  orgA: TestOrganization;
  admin: TestUser;
  broadcastId: string;
}

/** The outsider is Alice, the owner of A beside a second organization; the insider a platform admin. */
async function as(world: BroadcastWorld, sender: Sender): Promise<void> {
  if (sender === "outsider")
    await setTestUser(
      world.alice,
      createTestSession(world.alice.id, { activeOrganizationId: world.orgA.id }),
    );
  else await setTestUser(world.admin, createTestSession(world.admin.id));
}

const NOT_FOUND = { refuses: { status: 404, code: "NOT_FOUND" } } as const;

const row = async (world: BroadcastWorld) =>
  (await db.select().from(broadcasts).where(eq(broadcasts.id, world.broadcastId)))[0];

function reading(operation: string, send: (world: BroadcastWorld) => Promise<Answer>) {
  return {
    operation,
    async send(world, sender) {
      await as(world, sender);
      return send(world);
    },
    expect: NOT_FOUND,
  } satisfies IsolationCase<BroadcastWorld>;
}

const atOne = withAuth({ headers: { "If-Match": '"1"' } });

/** Broadcasts reach every organization, so Alice, an owner, meets the 404 of a path nothing serves. */
export const broadcastsIsolation: IsolationSuite<BroadcastWorld> = {
  module: "broadcasts",
  async reset() {
    await resetDb();
    await migrateJobs(jobsConnection(), [deliverNotificationJob.name]);
    clearTestUser();
  },
  async arrange() {
    const alice = await insertTestUser();
    const orgA = await insertTestOrganization(alice.id);
    const bob = await insertTestUser();
    await insertTestOrganization(bob.id);
    const admin = await insertTestUser({ role: PLATFORM_ADMIN_ROLE });
    const [broadcast] = await db
      .insert(broadcasts)
      .values({
        copy: { [DEFAULT_LOCALE]: { title: "T", body: "B" } },
        channels: ["in_app"],
        targetKind: "person",
        targetUserId: alice.id,
        targetPlatforms: [],
        targetLocales: [],
        createdBy: admin.id,
      })
      .returning({ id: broadcasts.id });
    if (!broadcast) throw new Error("a broadcast is written");
    return { alice, orgA, admin, broadcastId: broadcast.id };
  },
  cases: [
    reading("GET /api/v1/admin/broadcasts", () => GET(app, "/api/v1/admin/broadcasts", withAuth())),
    reading("GET /api/v1/admin/broadcasts/{id}", (world) =>
      GET(app, `/api/v1/admin/broadcasts/${world.broadcastId}`, withAuth()),
    ),
    reading("GET /api/v1/admin/broadcasts/{id}/preview", (world) =>
      GET(
        app,
        `/api/v1/admin/broadcasts/${world.broadcastId}/preview`,
        withAuth({ query: { locale: "fr" } }),
      ),
    ),
    reading("GET /api/v1/admin/broadcast-segments", () =>
      GET(app, "/api/v1/admin/broadcast-segments", withAuth()),
    ),
    reading("GET /api/v1/admin/broadcast-audience", (world) =>
      GET(
        app,
        "/api/v1/admin/broadcast-audience",
        withAuth({ query: { kind: "organization", organizationId: world.orgA.id } }),
      ),
    ),
    {
      operation: "POST /api/v1/admin/broadcasts",
      async send(world, sender) {
        await as(world, sender);
        return POST(
          app,
          "/api/v1/admin/broadcasts",
          {
            copy: { [DEFAULT_LOCALE]: { title: "T", body: "B" } },
            channels: ["in_app"],
            target: { kind: "organization", organizationId: world.orgA.id },
          },
          withAuth(),
        );
      },
      expect: NOT_FOUND,
      state: async () => (await db.select({ id: broadcasts.id }).from(broadcasts)).length,
    },
    {
      operation: "PATCH /api/v1/admin/broadcasts/{id}",
      async send(world, sender) {
        await as(world, sender);
        return PATCH(
          app,
          `/api/v1/admin/broadcasts/${world.broadcastId}`,
          { link: "/settings" },
          atOne,
        );
      },
      expect: NOT_FOUND,
      state: async (world) => (await row(world))?.link ?? null,
    },
    {
      operation: "POST /api/v1/admin/broadcasts/{id}/schedule",
      async send(world, sender) {
        await as(world, sender);
        return POST(
          app,
          `/api/v1/admin/broadcasts/${world.broadcastId}/schedule`,
          { at: new Date(Date.now() + 3_600_000).toISOString() },
          atOne,
        );
      },
      expect: NOT_FOUND,
      state: async (world) => (await row(world))?.status,
    },
    {
      operation: "POST /api/v1/admin/broadcasts/{id}/cancel",
      async send(world, sender) {
        await as(world, sender);
        return POST(app, `/api/v1/admin/broadcasts/${world.broadcastId}/cancel`, {}, atOne);
      },
      expect: NOT_FOUND,
      state: async (world) => (await row(world))?.status,
    },
    {
      operation: "POST /api/v1/admin/broadcasts/{id}/test",
      async send(world, sender) {
        await as(world, sender);
        return POST(
          app,
          `/api/v1/admin/broadcasts/${world.broadcastId}/test`,
          {},
          withAuth({ headers: { "Idempotency-Key": `"${sender}"` } }),
        );
      },
      expect: NOT_FOUND,
      state: async () => (await db.select({ id: notifications.id }).from(notifications)).length,
    },
  ],
};
