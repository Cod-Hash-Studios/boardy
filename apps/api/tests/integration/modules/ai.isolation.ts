import { clearTestUser } from "../../helpers/auth-mock";
import { resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { insertTestProposal } from "../../helpers/proposals";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface World {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
}

/** The AI module's routes: another's owner reads their own organization's alone. */
export const aiIsolation: IsolationSuite<World> = {
  module: "ai",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const { alice, orgA, bob, orgB } = await twoOrganizations();
    // A proposal of A's, which its acceptance counts.
    await insertTestProposal(orgA.id, {
      task: "probe.extract",
      subjectType: "organization",
      subjectId: orgA.id,
    });
    return { alice, orgA, bob, orgB };
  },
  cases: [
    {
      operation: "GET /api/v1/ai/acceptance",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/ai/acceptance", withAuth());
      },
      expect: {
        hides: { shows: (json) => (json as { data: { tasks: unknown[] } }).data.tasks.length > 0 },
      },
    },
  ],
};
