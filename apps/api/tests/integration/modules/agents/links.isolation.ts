import { eq } from "drizzle-orm";
import { agentLinks, projects } from "../../../../src/db/schema";
import { issueConnectorClient } from "../../../../src/modules/agents";
import { clearTestUser } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import {
  insertTestAgentLink,
  type TestOrganization,
  type TestUser,
} from "../../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../../helpers/isolation";
import { DELETE, GET, PATCH, POST, withAuth } from "../../../helpers/request";
import { createTestApp } from "../../../helpers/test-app";

const app = createTestApp();
const BACK = "http://localhost:8090/callback";

interface AgentsWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  projectId: string;
  linkId: string;
}

const linkOf = async (world: AgentsWorld) =>
  (await db.select().from(agentLinks).where(eq(agentLinks.id, world.linkId)))[0] ?? null;

/** A project of A, Pomelo, and Alice's link opened on it. */
export const agentsIsolation: IsolationSuite<AgentsWorld> = {
  module: "agents",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const world = await twoOrganizations();
    const [row] = await db
      .insert(projects)
      .values({
        organizationId: world.orgA.id,
        name: "Pomelo",
        logoColor: "#ff7a45",
      })
      .returning({ id: projects.id });
    if (!row) throw new Error("no project");
    const link = await insertTestAgentLink(world.alice.id, world.orgA.id, { projects: [row.id] });
    return { ...world, projectId: row.id, linkId: link.id };
  },
  cases: [
    {
      operation: "GET /api/v1/agent-links",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/agent-links", withAuth());
      },
      expect: {
        hides: {
          shows: (json, world) =>
            (json as { data: { id: string }[] }).data.some((row) => row.id === world.linkId),
        },
      },
    },
    {
      operation: "POST /api/v1/agent-links",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          "/api/v1/agent-links",
          { kind: "folder", name: "Claude", scope: [{ kind: "project", id: world.projectId }] },
          withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
        );
      },
      expect: { refuses: { status: 404, code: "TARGET_NOT_FOUND" } },
      state: async (world) =>
        (await db.select().from(agentLinks).where(eq(agentLinks.organizationId, world.orgA.id)))
          .length,
      audits: "agent_link.created",
    },
    {
      operation: "POST /api/v1/agent-links/grants",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          "/api/v1/agent-links/grants",
          {
            clientId: issueConnectorClient({ name: "Claude", redirectUris: [BACK] }),
            redirectUri: BACK,
            codeChallenge: "c".repeat(43),
            name: "Claude",
            scope: [{ kind: "project", id: world.projectId }],
          },
          withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
        );
      },
      expect: { refuses: { status: 404, code: "TARGET_NOT_FOUND" } },
      state: async (world) =>
        (await db.select().from(agentLinks).where(eq(agentLinks.organizationId, world.orgA.id)))
          .length,
      audits: "agent_link.created",
    },
    {
      operation: "PATCH /api/v1/agent-links/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return PATCH(
          app,
          `/api/v1/agent-links/${world.linkId}`,
          { name: "Autre" },
          withAuth({ headers: { "if-match": '"1"' } }),
        );
      },
      expect: { refuses: { status: 404, code: "AGENT_LINK_NOT_FOUND" } },
      state: async (world) => (await linkOf(world))?.name,
      audits: "agent_link.changed",
    },
    {
      operation: "DELETE /api/v1/agent-links/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(
          app,
          `/api/v1/agent-links/${world.linkId}`,
          withAuth({ headers: { "sec-fetch-site": "same-origin" } }),
        );
      },
      expect: { refuses: { status: 404, code: "AGENT_LINK_NOT_FOUND" } },
      state: async (world) => (await linkOf(world))?.revokedAt ?? null,
      audits: "agent_link.revoked",
    },
  ],
};
