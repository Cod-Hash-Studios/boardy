import { eq } from "drizzle-orm";
import { projects } from "../../../src/db/schema";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface StartWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
}

/** A start is its person's; the project and the board it makes are an organization's (STA-25). */
export const startIsolation: IsolationSuite<StartWorld> = {
  module: "start",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  arrange: () => twoOrganizations(),
  cases: [
    {
      operation: "POST /api/v1/start/again",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(app, "/api/v1/start/again", { words: "A poster for a cinema" }, withAuth());
      },
      expect: { confines: true },
      state: async (world) =>
        (await db.select().from(projects).where(eq(projects.organizationId, world.orgA.id))).length,
      audits: "project.created",
    },
  ],
};
