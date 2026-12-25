import { eq } from "drizzle-orm";
import { boards, projects, shares } from "../../../src/db/schema";
import { targetsHook } from "../../../src/modules/access";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { DELETE, GET, PATCH, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface AccessWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  projectId: string;
  boardId: string;
  shareId: string;
}

const shareOf = async (world: AccessWorld) =>
  (await db.select().from(shares).where(eq(shares.id, world.shareId)))[0] ?? null;

/** A project and a board of A, resolved in A alone. */
export const accessIsolation: IsolationSuite<AccessWorld> = {
  module: "access",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const { alice, orgA, bob, orgB } = await twoOrganizations();
    const [project] = await db
      .insert(projects)
      .values({ organizationId: orgA.id, name: "Pomelo", logoColor: "#ff7a45" })
      .returning({ id: projects.id });
    const projectId = project?.id ?? "";
    const [board] = await db
      .insert(boards)
      .values({ organizationId: orgA.id, projectId, name: "Maquettes app" })
      .returning({ id: boards.id });
    const boardId = board?.id ?? "";
    // The suite beside stands in for `projects` and `boards` (`access.test.ts`): the two rows are
    // named to it here, and are real, so a link's scope has a project and a board to name.
    targetsHook.set({
      ...targetsHook.get(),
      project: async (grant, id) =>
        grant.organizationId === orgA.id && id === projectId
          ? { projectId, name: "Pomelo", archived: false }
          : null,
      board: async (grant, id) =>
        grant.organizationId === orgA.id && id === boardId
          ? { projectId, name: "Maquettes app", archived: false }
          : null,
    });
    const [share] = await db
      .insert(shares)
      .values({
        organizationId: orgA.id,
        projectId,
        pendingEmail: "camille@test.dev",
        access: "view",
        sharedByUserId: alice.id,
      })
      .returning({ id: shares.id });
    if (!share) throw new Error("no share");
    return { alice, orgA, bob, orgB, projectId, boardId, shareId: share.id };
  },
  cases: [
    {
      operation: "GET /api/v1/projects/{id}/organization",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/projects/${world.projectId}/organization`, withAuth());
      },
      expect: { refuses: { status: 404, code: "TARGET_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/organization",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/organization`, withAuth());
      },
      expect: { refuses: { status: 404, code: "TARGET_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/projects/{id}/shares",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/projects/${world.projectId}/shares`, withAuth());
      },
      expect: { refuses: { status: 404, code: "TARGET_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/shares",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/shares`, withAuth());
      },
      expect: { refuses: { status: 404, code: "TARGET_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/shares",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          "/api/v1/shares",
          {
            target: { kind: "project", id: world.projectId },
            email: "julian@test.dev",
            access: "edit",
          },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "TARGET_NOT_FOUND" } },
      state: async () => (await db.select({ id: shares.id }).from(shares)).length,
      audits: "share.created",
    },
    {
      operation: "PATCH /api/v1/shares/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return PATCH(
          app,
          `/api/v1/shares/${world.shareId}`,
          { access: "comment" },
          withAuth({ headers: { "if-match": '"1"' } }),
        );
      },
      expect: { refuses: { status: 404, code: "SHARE_NOT_FOUND" } },
      state: async (world) => (await shareOf(world))?.access ?? null,
      audits: "share.changed",
    },
    {
      operation: "DELETE /api/v1/shares/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/shares/${world.shareId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "SHARE_NOT_FOUND" } },
      state: async (world) => (await shareOf(world)) !== null,
      audits: "share.withdrawn",
    },
  ],
};
