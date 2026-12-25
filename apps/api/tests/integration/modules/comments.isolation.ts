import { count, desc, eq } from "drizzle-orm";
import { agentLinks, comments, commentThreads } from "../../../src/db/schema";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestAgentLink, type TestOrganization, type TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { DELETE, GET, POST, withAuth } from "../../helpers/request";
import { maquettesOf, screenOn } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface CommentsWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  boardId: string;
  screenId: string;
  /** An open thread of Alice's, handed to nobody. */
  threadId: string;
  /** One handed to `linkId`, a link of Alice's. */
  handedId: string;
  resolvedId: string;
  linkId: string;
}

const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });
const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });

const threadOf = async (id: string) =>
  (await db.select().from(commentThreads).where(eq(commentThreads.id, id)))[0] ?? null;

/** The link the sender's bearer is, made last: the thread is handed to it before it answers. */
async function handToNewestLinkOf(userId: string, threadId: string): Promise<void> {
  const [link] = await db
    .select({ id: agentLinks.id })
    .from(agentLinks)
    .where(eq(agentLinks.userId, userId))
    .orderBy(desc(agentLinks.createdAt), desc(agentLinks.id))
    .limit(1);
  if (!link) throw new Error("no link");
  await db
    .update(commentThreads)
    .set({ handedToAgentLinkId: link.id, handedByUserId: userId })
    .where(eq(commentThreads.id, threadId));
}

/** A's Maquettes app, a screen with three threads of Alice's: open, handed to her link, resolved. */
export const commentsIsolation: IsolationSuite<CommentsWorld> = {
  module: "comments",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const world = await twoOrganizations();
    const organizationId = world.orgA.id;
    const { projectId, boardId, pageId } = await maquettesOf(organizationId);
    const screenId = await screenOn(organizationId, boardId, pageId);
    const link = await insertTestAgentLink(world.alice.id, organizationId, {
      projects: [projectId],
    });
    const base = { organizationId, boardId, screenId, x: 0.5, y: 0.5 };
    const rows = await db
      .insert(commentThreads)
      .values([
        { ...base, createdByUserId: world.alice.id },
        {
          ...base,
          createdByUserId: world.alice.id,
          handedToAgentLinkId: link.id,
          handedByUserId: world.alice.id,
        },
        { ...base, createdByUserId: world.alice.id, resolvedAt: new Date() },
      ])
      .returning({
        id: commentThreads.id,
        resolvedAt: commentThreads.resolvedAt,
        handed: commentThreads.handedToAgentLinkId,
      });
    const threadId = rows.find((row) => !row.resolvedAt && !row.handed)?.id ?? "";
    const handedId = rows.find((row) => row.handed)?.id ?? "";
    const resolvedId = rows.find((row) => row.resolvedAt)?.id ?? "";
    await db.insert(comments).values(
      [threadId, handedId, resolvedId].map((id) => ({
        organizationId,
        threadId: id,
        authorUserId: world.alice.id,
        body: "Le bouton est trop bas",
      })),
    );
    return { ...world, boardId, screenId, threadId, handedId, resolvedId, linkId: link.id };
  },
  cases: [
    {
      operation: "GET /api/v1/boards/{id}/threads",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/threads`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/screens/{id}/threads",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/screens/${world.screenId}/threads`,
          { x: 0.2, y: 0.4, body: "Et ici ?" },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "SCREEN_NOT_FOUND" } },
      state: async (world) =>
        (
          await db
            .select({ n: count() })
            .from(commentThreads)
            .where(eq(commentThreads.screenId, world.screenId))
        )[0]?.n,
      audits: "thread.created",
    },
    {
      operation: "POST /api/v1/threads/{id}/comments",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(app, `/api/v1/threads/${world.threadId}/comments`, { body: "Vu" }, key());
      },
      expect: { refuses: { status: 404, code: "THREAD_NOT_FOUND" } },
      state: async (world) =>
        (
          await db
            .select({ n: count() })
            .from(comments)
            .where(eq(comments.threadId, world.threadId))
        )[0]?.n,
      audits: "thread.replied",
    },
    {
      operation: "POST /api/v1/threads/{id}/hand",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/threads/${world.threadId}/hand`,
          { agentLinkId: world.linkId },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "THREAD_NOT_FOUND" } },
      state: async (world) => (await threadOf(world.threadId))?.handedToAgentLinkId,
      audits: "thread.handed",
    },
    {
      operation: "DELETE /api/v1/threads/{id}/hand",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/threads/${world.handedId}/hand`, removed);
      },
      expect: { refuses: { status: 404, code: "THREAD_NOT_FOUND" } },
      state: async (world) => (await threadOf(world.handedId))?.handedToAgentLinkId,
      audits: "thread.taken_back",
    },
    {
      operation: "POST /api/v1/threads/{id}/handled",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        // Only the link holding a thread says it handled: the insider's bearer is made by the sign-in.
        if (sender === "insider") await handToNewestLinkOf(world.alice.id, world.handedId);
        return POST(app, `/api/v1/threads/${world.handedId}/handled`, {}, withAuth());
      },
      expect: { refuses: { status: 404, code: "THREAD_NOT_FOUND" } },
      state: async (world) => (await threadOf(world.handedId))?.handledAt,
      audits: "thread.handled",
    },
    {
      operation: "POST /api/v1/threads/{id}/resolve",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(app, `/api/v1/threads/${world.threadId}/resolve`, undefined, removed);
      },
      expect: { refuses: { status: 404, code: "THREAD_NOT_FOUND" } },
      state: async (world) => (await threadOf(world.threadId))?.resolvedAt,
      audits: "thread.resolved",
    },
    {
      operation: "POST /api/v1/threads/{id}/reopen",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(app, `/api/v1/threads/${world.resolvedId}/reopen`, undefined, removed);
      },
      expect: { refuses: { status: 404, code: "THREAD_NOT_FOUND" } },
      state: async (world) => (await threadOf(world.resolvedId))?.resolvedAt,
      audits: "thread.reopened",
    },
    {
      operation: "GET /api/v1/agent/threads",
      async send(world, sender) {
        await signInSender(world, sender);
        // An agent's queue is its own link's: the thread is handed to the sender's newest link.
        if (sender === "insider") await handToNewestLinkOf(world.alice.id, world.handedId);
        return GET(app, "/api/v1/agent/threads", withAuth());
      },
      expect: {
        hides: {
          shows: (json, world) =>
            (json as { data: { id: string }[] }).data.some((row) => row.id === world.handedId),
        },
      },
    },
  ],
};
