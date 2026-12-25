import { boardPages, boards, liveContext, projects } from "../../../src/db/schema";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { heard } from "../../helpers/live";
import { credentialHeaders, GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface LiveWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  boardId: string;
  /** The rooms a send joined: what a refused room must not give. */
  joined: string[];
}

/** A board of A, Maquettes app: its room opens to A's members alone. */
export const liveIsolation: IsolationSuite<LiveWorld> = {
  module: "live",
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
    // Alice has it open in a tab: what her context's read answers.
    const [page] = await db
      .insert(boardPages)
      .values({ organizationId, boardId: board.id, name: "Page 1", position: 0 })
      .returning({ id: boardPages.id });
    await db.insert(liveContext).values({
      connection: crypto.randomUUID(),
      organizationId,
      userId: world.alice.id,
      boardId: board.id,
      pageId: page?.id ?? "",
      selection: [],
      view: { x: 0, y: 0, w: 1280, h: 720 },
    });
    return { ...world, boardId: board.id, joined: [] };
  },
  cases: [
    {
      operation: "POST /api/v1/boards/{id}/live",
      async send(world, sender) {
        await signInSender(world, sender);
        const left = new AbortController();
        const raw = await app.request(`http://localhost/api/v1/boards/${world.boardId}/live`, {
          method: "POST",
          headers: {
            ...credentialHeaders(),
            "content-type": "application/json",
            "sec-fetch-site": "same-origin",
          },
          body: "{}",
          signal: left.signal,
        });
        const room = await heard<{ type: string }>(raw, left);
        const first = await room.next();
        await room.close();
        if (first?.type === "joined") world.joined.push(first.type);
        // A refused room answers its refusal's body, as any request does.
        return { status: room.status, json: room.status === 200 ? first : room.refusal };
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) => world.joined.length,
    },
    {
      operation: "GET /api/v1/live/context",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/live/context", withAuth());
      },
      // Bob has no tab open, and a link of Alice's that does not open the board learns nothing of it.
      expect: {
        hides: {
          shows: (json, world) =>
            (json as { data: { open: { boardId: string } | null } }).data.open?.boardId ===
            world.boardId,
        },
      },
    },
  ],
};
