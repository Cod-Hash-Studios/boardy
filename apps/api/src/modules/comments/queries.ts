import type { ThreadState } from "@app/types/modules/comments/inputs";
import { COMMENT_LIMITS } from "@app/types/modules/comments/limits";
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { latestFirst, oldestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { user } from "../../db/schema/auth";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  scoped,
  scopedValues,
} from "../../db/tenant";
import { comments, commentThreads, type ThreadElement } from "./schema";

declare module "../../db/tenant" {
  interface GrantReasons {
    "comments-attach-sweep": "the cleanup asks for a thread's element to be looked for, in the organization its own row names";
  }
  interface CrossTenantReasons {
    "comments-attach-sweep": {
      kind: "job";
      why: "the cleanup finds, in every organization, the open threads whose element was never looked for";
    };
  }
}

const THREAD_COLUMNS = {
  id: commentThreads.id,
  boardId: commentThreads.boardId,
  screenId: commentThreads.screenId,
  x: commentThreads.x,
  y: commentThreads.y,
  element: commentThreads.element,
  elementSoughtAt: commentThreads.elementSoughtAt,
  resolvedAt: commentThreads.resolvedAt,
  handedToAgentLinkId: commentThreads.handedToAgentLinkId,
  handedByUserId: commentThreads.handedByUserId,
  handledAt: commentThreads.handledAt,
  createdAt: commentThreads.createdAt,
};
export type ThreadRow = {
  id: string;
  boardId: string;
  screenId: string;
  x: number;
  y: number;
  element: ThreadElement | null;
  elementSoughtAt: Date | null;
  resolvedAt: Date | null;
  handedToAgentLinkId: string | null;
  handedByUserId: string | null;
  handledAt: Date | null;
  createdAt: Date;
};

export async function findThread(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<ThreadRow | null> {
  return oneOrNull(
    tx
      .select(THREAD_COLUMNS)
      .from(commentThreads)
      .where(scoped(commentThreads, grant, eq(commentThreads.id, id)))
      .limit(1),
  );
}

export async function lockThread(
  grant: Grant,
  id: string,
  tx: Executor,
): Promise<ThreadRow | null> {
  return oneOrNull(
    locked(
      commentThreads,
      tx
        .select(THREAD_COLUMNS)
        .from(commentThreads)
        .where(scoped(commentThreads, grant, eq(commentThreads.id, id)))
        .limit(1),
    ),
  );
}

/** A board's threads, open or resolved, the newest first (CMT-01, CMT-08). */
export async function threadsOfBoard(
  grant: Grant,
  boardId: string,
  state: ThreadState,
  tx: Executor = executor(),
): Promise<ThreadRow[]> {
  return tx
    .select(THREAD_COLUMNS)
    .from(commentThreads)
    .where(
      scoped(
        commentThreads,
        grant,
        eq(commentThreads.boardId, boardId),
        state === "open" ? isNull(commentThreads.resolvedAt) : isNotNull(commentThreads.resolvedAt),
      ),
    )
    .orderBy(...latestFirst(commentThreads.createdAt, commentThreads.id))
    .limit(COMMENT_LIMITS.listed);
}

/** What the links named hold and have not handled, the oldest first: an agent's queue (CMT-04). */
export async function threadsHandedTo(
  grant: Grant,
  linkIds: readonly string[],
  tx: Executor = executor(),
): Promise<ThreadRow[]> {
  if (linkIds.length === 0) return [];
  return tx
    .select(THREAD_COLUMNS)
    .from(commentThreads)
    .where(
      scoped(
        commentThreads,
        grant,
        inArray(commentThreads.handedToAgentLinkId, [...linkIds]),
        isNull(commentThreads.handledAt),
        isNull(commentThreads.resolvedAt),
      ),
    )
    .orderBy(...oldestFirst(commentThreads.createdAt, commentThreads.id))
    .limit(COMMENT_LIMITS.listed);
}

export async function insertThread(
  grant: Grant,
  values: { boardId: string; screenId: string; x: number; y: number; createdByUserId: string },
  tx: Executor,
): Promise<string> {
  const row = await one(
    tx
      .insert(commentThreads)
      .values(scopedValues(grant, values))
      .returning({ id: commentThreads.id }),
    "an insert answers its row",
  );
  return row.id;
}

/** What was found under a thread's pin, `null` for nothing: looked for once. */
export async function setElement(
  grant: Grant,
  id: string,
  element: ThreadElement | null,
  tx: Executor,
): Promise<void> {
  await tx
    .update(commentThreads)
    .set({ element, elementSoughtAt: sql`now()` })
    .where(
      scoped(
        commentThreads,
        grant,
        eq(commentThreads.id, id),
        isNull(commentThreads.elementSoughtAt),
      ),
    );
}

/** The open threads whose element was never looked for, each with the grant of its organization. */
export async function unsoughtThreads(
  after: string | null,
  limit: number,
): Promise<{ id: string; grant: Grant }[]> {
  const rows = await executor()
    .select({ id: commentThreads.id, organizationId: commentThreads.organizationId })
    .from(commentThreads)
    .where(
      crossTenant(
        "comments-attach-sweep",
        and(isNull(commentThreads.elementSoughtAt), isNull(commentThreads.resolvedAt)),
        after ? gt(commentThreads.id, after) : undefined,
      ),
    )
    .orderBy(asc(commentThreads.id))
    .limit(limit);
  return rows.map(({ id, organizationId }) => ({
    id,
    grant: grantAccess(organizationId, "comments-attach-sweep"),
  }));
}

export async function insertComment(
  grant: Grant,
  values: {
    threadId: string;
    authorUserId: string;
    authorAgentLinkId: string | null;
    body: string;
  },
  tx: Executor,
): Promise<void> {
  await tx.insert(comments).values(scopedValues(grant, values));
}

export type CommentRow = {
  id: string;
  threadId: string;
  authorUserId: string | null;
  authorAgentLinkId: string | null;
  authorName: string | null;
  authorEmail: string | null;
  body: string;
  createdAt: Date;
};

/** The remarks of the threads named, the oldest first, with who wrote them. */
export async function commentsOf(
  grant: Grant,
  threadIds: readonly string[],
  tx: Executor = executor(),
): Promise<CommentRow[]> {
  if (threadIds.length === 0) return [];
  return tx
    .select({
      id: comments.id,
      threadId: comments.threadId,
      authorUserId: comments.authorUserId,
      authorAgentLinkId: comments.authorAgentLinkId,
      authorName: user.name,
      authorEmail: user.email,
      body: comments.body,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .leftJoin(user, eq(user.id, comments.authorUserId))
    .where(scoped(comments, grant, inArray(comments.threadId, [...threadIds])))
    .orderBy(...oldestFirst(comments.createdAt, comments.id));
}

/** The people who wrote in a thread, each once: who an answer is told to (CMT-03). */
export async function participantsOf(
  grant: Grant,
  threadId: string,
  tx: Executor,
): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ userId: comments.authorUserId })
    .from(comments)
    .where(
      scoped(comments, grant, eq(comments.threadId, threadId), isNotNull(comments.authorUserId)),
    );
  return rows.flatMap((row) => (row.userId === null ? [] : [row.userId]));
}

/** Handed to a link by a person, or taken back (`null`): either way no longer said handled. */
export async function setHanded(
  grant: Grant,
  id: string,
  to: { linkId: string; byUserId: string } | null,
  tx: Executor,
): Promise<void> {
  await tx
    .update(commentThreads)
    .set({
      handedToAgentLinkId: to?.linkId ?? null,
      handedByUserId: to?.byUserId ?? null,
      handledAt: null,
    })
    .where(scoped(commentThreads, grant, eq(commentThreads.id, id)));
}

export async function setHandled(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx
    .update(commentThreads)
    .set({ handledAt: sql`now()` })
    .where(scoped(commentThreads, grant, eq(commentThreads.id, id)));
}

export async function setResolved(
  grant: Grant,
  id: string,
  resolved: boolean,
  tx: Executor,
): Promise<void> {
  await tx
    .update(commentThreads)
    .set({ resolvedAt: resolved ? sql`now()` : null })
    .where(scoped(commentThreads, grant, eq(commentThreads.id, id)));
}

/** The threads a link holds, locked in their order, for the withdrawal that takes them back (CMT-10). */
export async function lockThreadsHandedTo(
  grant: Grant,
  linkId: string,
  tx: Executor,
): Promise<{ id: string; screenId: string }[]> {
  return locked(
    commentThreads,
    tx
      .select({ id: commentThreads.id, screenId: commentThreads.screenId })
      .from(commentThreads)
      .where(scoped(commentThreads, grant, eq(commentThreads.handedToAgentLinkId, linkId)))
      .orderBy(commentThreads.id),
  );
}

export async function unhandThreads(
  grant: Grant,
  ids: readonly string[],
  tx: Executor,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(commentThreads)
    .set({ handedToAgentLinkId: null, handedByUserId: null, handledAt: null })
    .where(scoped(commentThreads, grant, inArray(commentThreads.id, [...ids])));
}
