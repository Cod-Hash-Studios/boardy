import { expect } from "bun:test";
import type { AuditAction, WriteRouteOf } from "@app/types";
import { eq } from "drizzle-orm";
import { auditLog, comments, commentThreads } from "../../../src/db/schema";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { DELETE, POST, withAgent, withAuth } from "../../helpers/request";
import { maquettesOf, screenOn } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `comments` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });

/** An owner signed in, a screen of Maquettes app with one thread of theirs, handed to their link. */
async function pinned({ resolved = false } = {}) {
  const { user, org } = await signInMember("owner");
  const organizationId = org.id;
  const { projectId, boardId, pageId } = await maquettesOf(organizationId);
  const screenId = await screenOn(organizationId, boardId, pageId);
  const link = await insertTestAgentLink(user.id, organizationId, { projects: [projectId] });
  const [thread] = await db
    .insert(commentThreads)
    .values({
      organizationId,
      boardId,
      screenId,
      x: 0.5,
      y: 0.5,
      createdByUserId: user.id,
      handedToAgentLinkId: link.id,
      handedByUserId: user.id,
      resolvedAt: resolved ? new Date() : null,
    })
    .returning({ id: commentThreads.id });
  if (!thread) throw new Error("no thread");
  await db
    .insert(comments)
    .values({ organizationId, threadId: thread.id, authorUserId: user.id, body: "Trop bas" });
  return { screenId, threadId: thread.id, link };
}

const recorded = async (action: AuditAction) =>
  (await db.select({ id: auditLog.id }).from(auditLog).where(eq(auditLog.action, action))).length;

const threadGoneBeside = (path: (id: string) => string, body: unknown) => async () => {
  const { threadId } = await pinned({ resolved: true });
  const answer = await beside(
    (tx) => tx`delete from comment_thread where id = ${threadId}`,
    () => POST(app, path(threadId), body, withAuth()),
  );
  expect(answer.status).toBe(404);
  expectFail(answer.json, "THREAD_NOT_FOUND");
};

export const COMMENTS_CASES = {
  "POST /api/v1/screens/{id}/threads": {
    name: "a thread pinned beside its screen's archiving answers 404 and pins nothing",
    run: async () => {
      const { screenId } = await pinned();
      const answer = await beside(
        // Held for update, as an archiving holds it: the pin's foreign key waits on the row.
        async (tx) => {
          await tx`select 1 from screen where id = ${screenId} for update`;
          await tx`update screen set archived_at = now() where id = ${screenId}`;
        },
        () =>
          POST(
            app,
            `/api/v1/screens/${screenId}/threads`,
            { x: 0.1, y: 0.1, body: "Ici" },
            withAuth(),
          ),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "SCREEN_NOT_FOUND");
      expect(
        (await db.select().from(commentThreads).where(eq(commentThreads.screenId, screenId)))
          .length,
      ).toBe(1);
    },
  },
  "POST /api/v1/threads/{id}/comments": {
    name: "an answer beside the deletion of its thread answers 404",
    run: threadGoneBeside((id) => `/api/v1/threads/${id}/comments`, { body: "Vu" }),
  },
  "POST /api/v1/threads/{id}/hand": {
    name: "a thread handed beside its deletion answers 404",
    run: async () => {
      const { threadId, link } = await pinned();
      const answer = await beside(
        (tx) => tx`delete from comment_thread where id = ${threadId}`,
        () => POST(app, `/api/v1/threads/${threadId}/hand`, { agentLinkId: link.id }, withAuth()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "THREAD_NOT_FOUND");
    },
  },
  "DELETE /api/v1/threads/{id}/hand": {
    name: "a thread taken back beside another's taking it back answers it as it is, and records nothing",
    run: async () => {
      const { threadId } = await pinned();
      const answer = await beside(
        (tx) =>
          tx`update comment_thread set handed_to_agent_link_id = null, handed_by_user_id = null where id = ${threadId}`,
        () => DELETE(app, `/api/v1/threads/${threadId}/hand`, removed),
      );
      expect(answer.status).toBe(200);
      expectSuccess<{ handedTo: unknown }>(answer.json);
      expect(answer.json.data.handedTo).toBeNull();
      expect(await recorded("thread.taken_back")).toBe(0);
    },
  },
  "POST /api/v1/threads/{id}/handled": {
    name: "an agent saying a thread handled beside its being taken back is refused",
    run: async () => {
      const { threadId, link } = await pinned();
      const answer = await beside(
        (tx) =>
          tx`update comment_thread set handed_to_agent_link_id = null, handed_by_user_id = null where id = ${threadId}`,
        () => POST(app, `/api/v1/threads/${threadId}/handled`, {}, withAgent(link.secret)),
      );
      expect(answer.status).toBe(403);
      expectFail(answer.json, "THREAD_NOT_HANDED_TO_YOU");
      expect(await recorded("thread.handled")).toBe(0);
    },
  },
  "POST /api/v1/threads/{id}/resolve": {
    name: "a thread resolved beside another's resolving it answers it as it is, and records nothing",
    run: async () => {
      const { threadId } = await pinned();
      const answer = await beside(
        (tx) => tx`update comment_thread set resolved_at = now() where id = ${threadId}`,
        () => POST(app, `/api/v1/threads/${threadId}/resolve`, undefined, removed),
      );
      expect(answer.status).toBe(200);
      expect(await recorded("thread.resolved")).toBe(0);
    },
  },
  "POST /api/v1/threads/{id}/reopen": {
    name: "a thread reopened beside its deletion answers 404",
    run: threadGoneBeside((id) => `/api/v1/threads/${id}/reopen`, undefined),
  },
} satisfies Record<WriteRouteOf<"comments">, Case>;
