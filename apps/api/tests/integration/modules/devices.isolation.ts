import { and, eq } from "drizzle-orm";
import { devices } from "../../../src/db/schema";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { createTestSession, insertTestUser, type TestUser } from "../../helpers/factories";
import type { IsolationSuite, Sender } from "../../helpers/isolation";
import { DELETE, PUT, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Another person naming the same installation reaches a row of their own, never the owner's. */
const app = createTestApp();

interface World {
  owner: TestUser;
  other: TestUser;
  installationId: string;
}

async function as(world: World, sender: Sender) {
  const person = sender === "insider" ? world.owner : world.other;
  await setTestUser(person, createTestSession(person.id));
}

const ownersDevice = async (world: World) =>
  db
    .select({ fid: devices.fid, appVersion: devices.appVersion })
    .from(devices)
    .where(
      and(eq(devices.userId, world.owner.id), eq(devices.installationId, world.installationId)),
    );

export const devicesIsolation: IsolationSuite<World> = {
  module: "devices",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const owner = await insertTestUser();
    const other = await insertTestUser();
    const installationId = crypto.randomUUID();
    await db.insert(devices).values({
      userId: owner.id,
      installationId,
      fid: "fid-owner",
      platform: "ios",
      appVersion: "1.0.0",
    });
    return { owner, other, installationId };
  },
  cases: [
    {
      operation: "PUT /api/v1/devices/{installationId}",
      async send(world, sender) {
        await as(world, sender);
        return PUT(
          app,
          `/api/v1/devices/${world.installationId}`,
          { fid: `fid-${sender}`, platform: "ios", appVersion: "2.0.0" },
          withAuth(),
        );
      },
      expect: { confines: true },
      state: ownersDevice,
    },
    {
      operation: "DELETE /api/v1/devices/{installationId}",
      async send(world, sender) {
        await as(world, sender);
        return DELETE(
          app,
          `/api/v1/devices/${world.installationId}`,
          withAuth({ headers: { "sec-fetch-site": "same-origin" } }),
        );
      },
      expect: { confines: true },
      state: ownersDevice,
    },
  ],
};
