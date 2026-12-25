import { and, asc, count, eq, inArray, isNull, sum } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { bumpRevision } from "../../../db/revision";
import { type Executor, type Grant, scoped } from "../../../db/tenant";
import { screens } from "../schema";
import { shown } from "./shared";

/** Which subject a held screen waits under; the holder chain is resolved by the caller. */
export async function holdScreens(
  grant: Grant,
  subjectId: string,
  where: {
    boardId?: string;
    pageId?: string;
    parentNodeIds?: readonly string[];
    boardIds?: readonly string[];
  },
  tx: Executor,
): Promise<void> {
  const conditions = [
    where.boardId ? eq(screens.boardId, where.boardId) : undefined,
    where.pageId ? eq(screens.pageId, where.pageId) : undefined,
    where.parentNodeIds ? inArray(screens.parentNodeId, [...where.parentNodeIds]) : undefined,
    where.boardIds ? inArray(screens.boardId, [...where.boardIds]) : undefined,
  ];
  if (where.parentNodeIds?.length === 0 || where.boardIds?.length === 0) return;
  await tx
    .update(screens)
    .set({ heldBy: subjectId })
    .where(scoped(screens, grant, ...conditions, shown()));
}

/** The screens held under a subject: what its restore brings back, counted against the bounds. */
export async function heldUnder(
  grant: Grant,
  subjectId: string,
  tx: Executor,
): Promise<{ count: number; bytes: number }> {
  const [row] = await tx
    .select({ count: count(), bytes: sum(screens.sizeBytes).mapWith(Number) })
    .from(screens)
    .where(scoped(screens, grant, eq(screens.heldBy, subjectId), isNull(screens.archivedAt)));
  return { count: row?.count ?? 0, bytes: row?.bytes ?? 0 };
}

/** The files of the screens held under a subject, for their folders' rooms (§6.9). */
export async function heldFiles(
  grant: Grant,
  subjectId: string,
  tx: Executor,
): Promise<{ boardId: string; path: string; fileSha256: string }[]> {
  return tx
    .select({ boardId: screens.boardId, path: screens.path, fileSha256: screens.fileSha256 })
    .from(screens)
    .where(scoped(screens, grant, eq(screens.heldBy, subjectId), isNull(screens.archivedAt)));
}

/** The screens waiting under a subject whose path a shown one of their board took meanwhile. */
export async function heldOnTakenPaths(
  grant: Grant,
  subjectId: string,
  tx: Executor,
): Promise<{ id: string; boardId: string; path: string }[]> {
  const taker = alias(screens, "taker");
  return tx
    .select({ id: screens.id, boardId: screens.boardId, path: screens.path })
    .from(screens)
    .innerJoin(
      taker,
      and(
        eq(taker.organizationId, screens.organizationId),
        eq(taker.boardId, screens.boardId),
        eq(taker.path, screens.path),
        isNull(taker.archivedAt),
        isNull(taker.heldBy),
      ),
    )
    .where(scoped(screens, grant, eq(screens.heldBy, subjectId), isNull(screens.archivedAt)))
    .orderBy(asc(screens.id));
}

export async function releaseHeld(grant: Grant, subjectId: string, tx: Executor): Promise<void> {
  await tx
    .update(screens)
    .set({ heldBy: null, revision: bumpRevision(screens.revision) })
    .where(scoped(screens, grant, eq(screens.heldBy, subjectId)));
}

export async function deleteHeld(grant: Grant, subjectId: string, tx: Executor): Promise<void> {
  await tx.delete(screens).where(scoped(screens, grant, eq(screens.heldBy, subjectId)));
}
