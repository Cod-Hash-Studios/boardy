import { expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import {
  archiveEntries,
  boardNodes,
  boardPages,
  boardPublications,
  boards,
  member,
  projects,
  shares,
} from "../../../src/db/schema";
import { agentActor } from "../../../src/modules/audit";
import { changePage } from "../../../src/modules/boards/changes";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestOrganization,
  insertTestUser,
  insertTestZone,
  type TestOrganization,
  type TestUser,
  testCaller,
} from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { DELETE, GET, PATCH, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface BoardsWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  projectId: string;
  boardId: string;
  pageId: string;
  otherPageId: string;
  zoneId: string;
  publicationId: string;
}

const boardOf = async (world: BoardsWorld) =>
  (await db.select().from(boards).where(eq(boards.id, world.boardId)))[0] ?? null;
const pageOf = async (world: BoardsWorld, id = world.pageId) =>
  (await db.select().from(boardPages).where(eq(boardPages.id, id)))[0] ?? null;
const publicationOf = async (world: BoardsWorld) =>
  (
    await db.select().from(boardPublications).where(eq(boardPublications.id, world.publicationId))
  )[0] ?? null;
const zoneOf = async (world: BoardsWorld) =>
  (await db.select().from(boardNodes).where(eq(boardNodes.id, world.zoneId)))[0] ?? null;

const removed = { headers: { "sec-fetch-site": "same-origin" } };

/** A project of A, Pomelo, its board Maquettes app, two pages, a zone on the first, which is published. */
export const boardsIsolation: IsolationSuite<BoardsWorld> = {
  module: "boards",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const world = await twoOrganizations();
    const organizationId = world.orgA.id;
    const [project] = await db
      .insert(projects)
      .values({ organizationId, name: "Pomelo", logoColor: "#ff7a45" })
      .returning({ id: projects.id });
    if (!project) throw new Error("no project");
    const [board] = await db
      .insert(boards)
      .values({ organizationId, projectId: project.id, name: "Maquettes app" })
      .returning({ id: boards.id });
    if (!board) throw new Error("no board");
    const pages = await db
      .insert(boardPages)
      .values([
        { organizationId, boardId: board.id, name: "Page 1", position: 0 },
        { organizationId, boardId: board.id, name: "Page 2", position: 1 },
      ])
      .returning({ id: boardPages.id, position: boardPages.position });
    const pageId = pages.find((page) => page.position === 0)?.id ?? "";
    const otherPageId = pages.find((page) => page.position === 1)?.id ?? "";
    const zoneId = await insertTestZone(organizationId, pageId, { w: 100, h: 100 });
    const [publication] = await db
      .insert(boardPublications)
      .values({
        organizationId,
        boardId: board.id,
        pageId,
        name: "Achat",
        token: "a-published-prototype-of-pomelo1",
        device: "auto",
      })
      .returning({ id: boardPublications.id });
    if (!publication) throw new Error("no publication");
    return {
      ...world,
      projectId: project.id,
      boardId: board.id,
      pageId,
      otherPageId,
      zoneId,
      publicationId: publication.id,
    };
  },
  cases: [
    {
      operation: "GET /api/v1/projects/{id}/boards",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/projects/${world.projectId}/boards`, withAuth());
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      // A board's link sees its project, and lists there the boards it reaches: its own.
      boardScopeReads: true,
    },
    {
      operation: "GET /api/v1/recent-boards",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/recent-boards", withAuth());
      },
      // Listed for who may open it alone: another organization's, or a link's on other boards, lacks it.
      expect: {
        hides: {
          shows: (json, world) =>
            (json as { data: { id: string }[] }).data.some((found) => found.id === world.boardId),
        },
      },
    },
    {
      operation: "GET /api/v1/boards",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/boards", withAuth({ query: { q: "maquettes" } }));
      },
      // Found by who may open it alone: another organization's search, or a link's on other boards, lacks it.
      expect: {
        hides: {
          shows: (json, world) =>
            (json as { data: { id: string }[] }).data.some((found) => found.id === world.boardId),
        },
      },
    },
    {
      operation: "POST /api/v1/projects/{id}/boards",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/projects/${world.projectId}/boards`,
          { name: "Site vitrine" },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      state: async (world) =>
        (await db.select().from(boards).where(eq(boards.projectId, world.projectId))).filter(
          (board) => board.name === "Site vitrine",
        ).length,
      audits: "board.created",
    },
    {
      operation: "GET /api/v1/boards/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "PATCH /api/v1/boards/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return PATCH(
          app,
          `/api/v1/boards/${world.boardId}`,
          { name: "Autre" },
          withAuth({ headers: { "if-match": '"1"' } }),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) => (await boardOf(world))?.name,
      audits: "board.renamed",
    },
    {
      operation: "DELETE /api/v1/boards/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/boards/${world.boardId}`, withAuth(removed));
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) => (await boardOf(world))?.archivedAt ?? null,
      audits: "board.archived",
    },
    {
      operation: "GET /api/v1/boards/{id}/public-link",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/public-link`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "PUT /api/v1/boards/{id}/public-link",
      async send(world, sender) {
        await signInSender(world, sender);
        return PUT(
          app,
          `/api/v1/boards/${world.boardId}/public-link`,
          { enabled: true },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      // Private before, and private after another organization's person asked.
      state: async (world) => (await boardOf(world))?.publicToken !== null,
      audits: "board.made_public",
    },
    {
      operation: "GET /api/v1/boards/{id}/publications",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/publications`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/publications",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/publications`,
          { name: "Parcours", pageId: world.pageId },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (
          await db
            .select()
            .from(boardPublications)
            .where(eq(boardPublications.boardId, world.boardId))
        ).length,
      audits: "board.prototype_published",
    },
    {
      operation: "PATCH /api/v1/publications/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return PATCH(
          app,
          `/api/v1/publications/${world.publicationId}`,
          { name: "Parcours" },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "PUBLICATION_NOT_FOUND" } },
      state: async (world) => (await publicationOf(world))?.name,
      audits: "board.prototype_changed",
    },
    {
      operation: "DELETE /api/v1/publications/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/publications/${world.publicationId}`, withAuth(removed));
      },
      expect: { refuses: { status: 404, code: "PUBLICATION_NOT_FOUND" } },
      state: async (world) => (await publicationOf(world)) !== null,
      audits: "board.prototype_cut",
    },
    {
      operation: "GET /api/v1/boards/{id}/play",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/play`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/pages",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/pages`,
          { name: "Onboarding", position: 2 },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (await db.select().from(boardPages).where(eq(boardPages.boardId, world.boardId))).length,
      audits: "page.created",
    },
    {
      operation: "GET /api/v1/pages/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/pages/${world.pageId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "PAGE_NOT_FOUND" } },
    },
    {
      operation: "PATCH /api/v1/pages/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return PATCH(
          app,
          `/api/v1/pages/${world.pageId}`,
          { name: "Accueil" },
          withAuth({ headers: { "if-match": '"1"' } }),
        );
      },
      expect: { refuses: { status: 404, code: "PAGE_NOT_FOUND" } },
      state: async (world) => (await pageOf(world))?.name,
      audits: "page.renamed",
    },
    {
      operation: "DELETE /api/v1/pages/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/pages/${world.otherPageId}`, withAuth(removed));
      },
      expect: { refuses: { status: 404, code: "PAGE_NOT_FOUND" } },
      state: async (world) => (await pageOf(world, world.otherPageId))?.archivedAt ?? null,
      audits: "page.archived",
    },
    {
      operation: "POST /api/v1/pages/{id}/changes",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/pages/${world.pageId}/changes`,
          { changes: [{ op: "rename", id: world.zoneId, name: "Inscription" }] },
          withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
        );
      },
      expect: { refuses: { status: 404, code: "PAGE_NOT_FOUND" } },
      state: async (world) => (await zoneOf(world))?.name,
      audits: "page.changed",
    },
    {
      operation: "POST /api/v1/pages/{id}/sent-things",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/pages/${world.pageId}/sent-things`,
          { toPageId: world.otherPageId, things: [{ id: world.zoneId }] },
          withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
        );
      },
      expect: { refuses: { status: 404, code: "PAGE_NOT_FOUND" } },
      state: async (world) => (await zoneOf(world))?.pageId,
      audits: "page.changed",
      auditsTimes: 2,
    },
    {
      operation: "DELETE /api/v1/nodes/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/nodes/${world.zoneId}`, withAuth(removed));
      },
      expect: { refuses: { status: 404, code: "NODE_NOT_FOUND" } },
      state: async (world) => (await zoneOf(world))?.archivedAt ?? null,
      audits: "node.archived",
    },
  ],
};

/**
 * The batch's `restore` is an undo of one's own deletion, never a door to the archives: what the archives would refuse a caller, the batch skips.
 */
export function boardsIsolationMore(): void {
  /** Alice, owner, deleted the zone of Maquettes app: its entry waits, hers. */
  async function deleted() {
    const alice = await insertTestUser();
    const org = await insertTestOrganization(alice.id, "owner");
    const [project] = await db
      .insert(projects)
      .values({ organizationId: org.id, name: "Pomelo", logoColor: "#ff7a45" })
      .returning({ id: projects.id });
    const [board] = await db
      .insert(boards)
      .values({ organizationId: org.id, projectId: project?.id ?? "", name: "Maquettes app" })
      .returning({ id: boards.id });
    const [page] = await db
      .insert(boardPages)
      .values({ organizationId: org.id, boardId: board?.id ?? "", name: "Page 1", position: 0 })
      .returning({ id: boardPages.id });
    const zoneId = await insertTestZone(org.id, page?.id ?? "", { w: 100, h: 100 });
    await setTestUser(alice, createTestSession(alice.id, { activeOrganizationId: org.id }));
    const archived = await DELETE(app, `/api/v1/nodes/${zoneId}`, withAuth(removed));
    expect(archived.status).toBe(204);
    return {
      alice,
      org,
      projectId: project?.id ?? "",
      boardId: board?.id ?? "",
      pageId: page?.id ?? "",
      zoneId,
    };
  }

  const waiting = async (zoneId: string) => {
    expect(
      await db.select().from(archiveEntries).where(eq(archiveEntries.subjectId, zoneId)),
    ).toHaveLength(1);
    expect(
      (await db.select().from(boardNodes).where(eq(boardNodes.id, zoneId)))[0]?.archivedAt,
    ).not.toBeNull();
  };

  it("a guest with `edit` restores another's deleted zone: skipped `gone`, the entry still waits", async () => {
    const world = await deleted();
    const camille = await insertTestUser();
    await addTestMember(world.org.id, camille.id, "guest");
    const [held] = await db
      .select({ id: member.id })
      .from(member)
      .where(eq(member.userId, camille.id));
    await db.insert(shares).values({
      organizationId: world.org.id,
      projectId: world.projectId,
      boardId: world.boardId,
      memberId: held?.id ?? null,
      access: "edit",
    });
    await setTestUser(
      camille,
      createTestSession(camille.id, { activeOrganizationId: world.org.id }),
    );
    const answer = await POST<{ data: { applied: number; skipped: unknown[] } }>(
      app,
      `/api/v1/pages/${world.pageId}/changes`,
      { changes: [{ op: "restore", id: world.zoneId }] },
      withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
    );
    expect(answer.status).toBe(200);
    expect(answer.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: world.zoneId, reason: "gone" }],
    });
    await waiting(world.zoneId);
  });

  it("an agent's batch restoring: `gone`", async () => {
    const world = await deleted();
    const link = await insertTestAgentLink(world.alice.id, world.org.id, {
      projects: [world.projectId],
    });
    const person = testCaller(world.alice, world.org.id);
    const agent = {
      ...person,
      actor: agentActor({ id: link.id, name: "Claude Code · MacBook" }, world.alice.id),
      agent: {
        linkId: link.id,
        name: "Claude Code · MacBook",
        capabilities: [],
        scope: {
          projectIds: new Set([world.projectId]),
          boardIds: new Set<string>(),
          projectsOfBoards: new Set<string>(),
        },
      },
    } as unknown as typeof person;
    const answer = await changePage(agent, world.pageId, {
      changes: [{ op: "restore", id: world.zoneId }],
    });
    expect(answer).toMatchObject({ applied: 0, skipped: [{ id: world.zoneId, reason: "gone" }] });
    await waiting(world.zoneId);
  });

  it("BRD-34: an agent's link on the page's batch arranges with `arrange`, with or without bases; without it, refused, nothing moved", async () => {
    const world = await deleted();
    const zoneId = await insertTestZone(world.org.id, world.pageId, {
      name: "Parcours",
      w: 100,
      h: 100,
    });
    const writer = await insertTestAgentLink(world.alice.id, world.org.id, {
      projects: [world.projectId],
      capabilities: ["write_screens"],
    });
    const move = (secret: string, x: number, base?: number) =>
      POST(
        app,
        `/api/v1/pages/${world.pageId}/changes`,
        { changes: [{ op: "move", id: zoneId, x, y: 50, ...(base ? { base } : {}) }] },
        withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
      );
    // The capability the route names is the link's to hold: one that writes screens arranges nothing.
    for (const base of [undefined, 1]) {
      const refused = await move(writer.secret, 50, base);
      expect([refused.status, (refused.json as { code?: string }).code]).toEqual([
        403,
        "AGENT_CAPABILITY_MISSING",
      ]);
    }
    const place = async () => {
      const [zone] = await db.select().from(boardNodes).where(eq(boardNodes.id, zoneId));
      return [zone?.x, zone?.y];
    };
    expect(await place()).toEqual([0, 0]);
    const arranger = await insertTestAgentLink(world.alice.id, world.org.id, {
      projects: [world.projectId],
    });
    expect((await move(arranger.secret, 70)).status).toBe(200);
    expect(await place()).toEqual([70, 50]);
  });
}
