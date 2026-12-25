import { withTransaction } from "../../../src/db/tenant";
import { personActor, recordAudit } from "../../../src/modules/audit";
import { clearTestUser } from "../../helpers/auth-mock";
import { resetDb } from "../../helpers/db";
import { grantTo, type TestOrganization, type TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface AuditWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  /** The target of the entry written in A. */
  targetId: string;
}

const holdsEntry = (json: unknown, world: AuditWorld) =>
  (json as { data: { targetId: string | null }[] }).data.some(
    (entry) => entry.targetId === world.targetId,
  );

/** The audit log, read by an owner of each organization. */
export const auditIsolation: IsolationSuite<AuditWorld> = {
  module: "audit",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const { alice, orgA, bob, orgB } = await twoOrganizations();
    const targetId = crypto.randomUUID();
    await withTransaction((tx) =>
      recordAudit(
        {
          grant: grantTo(orgA.id),
          action: "member.joined",
          actor: personActor(alice, null),
          targetType: "member",
          targetId,
          metadata: { role: "confidential" },
        },
        tx,
      ),
    );
    return { alice, orgA, bob, orgB, targetId };
  },
  cases: [
    {
      operation: "GET /api/v1/audit",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/audit", withAuth());
      },
      expect: { hides: { shows: holdsEntry } },
    },
    {
      operation: "GET /api/v1/audit",
      variant: "filtering by an actor of the other organization",
      async send(world, sender) {
        // Alice's id is not secret, so the filter must narrow within the tenant, never past it.
        await signInSender(world, sender);
        return GET(app, "/api/v1/audit", withAuth({ query: { actorId: world.alice.id } }));
      },
      expect: { hides: { shows: holdsEntry } },
    },
  ],
};
