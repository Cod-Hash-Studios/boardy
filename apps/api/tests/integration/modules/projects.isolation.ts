import { and, eq } from "drizzle-orm";
import { projects } from "../../../src/db/schema";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { DELETE, GET, PATCH, POST, PUT, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface ProjectsWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  projectId: string;
}

const projectOf = async (world: ProjectsWorld) =>
  (await db.select().from(projects).where(eq(projects.id, world.projectId)))[0] ?? null;

/** A project of A, Pomelo. */
export const projectsIsolation: IsolationSuite<ProjectsWorld> = {
  module: "projects",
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
        createdByUserId: world.alice.id,
      })
      .returning({ id: projects.id });
    if (!row) throw new Error("no project");
    return { ...world, projectId: row.id };
  },
  cases: [
    {
      operation: "GET /api/v1/projects",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/projects", withAuth());
      },
      expect: {
        hides: {
          shows: (json, world) =>
            (json as { data: { id: string }[] }).data.some((row) => row.id === world.projectId),
        },
      },
      // A board's link lists the project its board is in, as its board's answers name it.
      boardScopeReads: true,
    },
    {
      operation: "POST /api/v1/projects",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          "/api/v1/projects",
          { name: "Dovetail", logo: { color: "#0b8a6a" } },
          withAuth(),
        );
      },
      expect: { confines: true },
      // The folders it makes, by their name: the agent pass makes one of its own to scope a link to.
      state: async (world) =>
        (
          await db
            .select()
            .from(projects)
            .where(and(eq(projects.organizationId, world.orgA.id), eq(projects.name, "Dovetail")))
        ).length,
      audits: "project.created",
    },
    {
      operation: "GET /api/v1/projects/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/projects/${world.projectId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      // A board's link sees its project's home, where its own board alone shows.
      boardScopeReads: true,
    },
    {
      operation: "PATCH /api/v1/projects/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return PATCH(
          app,
          `/api/v1/projects/${world.projectId}`,
          { name: "Autre" },
          withAuth({ headers: { "if-match": '"1"' } }),
        );
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      state: async (world) => (await projectOf(world))?.name,
      audits: "project.renamed",
    },
    {
      operation: "DELETE /api/v1/projects/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/projects/${world.projectId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      state: async (world) => (await projectOf(world))?.archivedAt ?? null,
      audits: "project.archived",
    },
    {
      operation: "GET /api/v1/projects/{id}/rules",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/projects/${world.projectId}/rules`, withAuth());
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
    },
    {
      operation: "PUT /api/v1/projects/{id}/rules",
      async send(world, sender) {
        await signInSender(world, sender);
        return PUT(
          app,
          `/api/v1/projects/${world.projectId}/rules`,
          { text: "- Un seul orange." },
          withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
        );
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      state: async (world) => (await projectOf(world))?.rules ?? null,
      audits: "project.rules_written",
    },
  ],
};
