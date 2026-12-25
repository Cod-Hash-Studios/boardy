import { PLATFORM_ADMIN_ROLE } from "@app/types/modules/auth/enums";
import { addDays, dayIn } from "@app/utils/calendar";
import { env } from "../../../src/config/env";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { resetDb } from "../../helpers/db";
import {
  createTestSession,
  insertTestOrganization,
  insertTestUser,
  type TestOrganization,
  type TestUser,
} from "../../helpers/factories";
import type { IsolationSuite, Sender } from "../../helpers/isolation";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface StatsWorld {
  alice: TestUser;
  orgA: TestOrganization;
  admin: TestUser;
}

/** The statistics read every organization, so Alice, an owner, meets the 404 of a path nothing serves. */
export const statsAdminIsolation: IsolationSuite<StatsWorld> = {
  module: "stats",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const alice = await insertTestUser();
    const orgA = await insertTestOrganization(alice.id);
    const bob = await insertTestUser();
    await insertTestOrganization(bob.id);
    const admin = await insertTestUser({ role: PLATFORM_ADMIN_ROLE });
    return { alice, orgA, admin };
  },
  cases: [
    {
      operation: "GET /api/v1/admin/stats",
      async send(world, sender: Sender) {
        if (sender === "outsider")
          await setTestUser(
            world.alice,
            createTestSession(world.alice.id, { activeOrganizationId: world.orgA.id }),
          );
        else await setTestUser(world.admin, createTestSession(world.admin.id));
        const today = dayIn(new Date(), env.STATS_TIME_ZONE);
        const { status, json } = await GET(
          app,
          "/api/v1/admin/stats",
          withAuth({ query: { from: addDays(today, -6), to: today } }),
        );
        return { status, json };
      },
      expect: { refuses: { status: 404, code: "NOT_FOUND" } },
    },
  ],
};
