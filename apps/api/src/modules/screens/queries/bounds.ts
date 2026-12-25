import { count, eq, inArray, isNull, sql, sum } from "drizzle-orm";
import { type Executor, executor, type Grant, scoped } from "../../../db/tenant";
import { proposalsHook } from "../proposals";
import { boardFiles, screenAssets, screenParts, screens, variablesSheets } from "../schema";
import { shown } from "./shared";

/* What the bounds count: */

/**
 * Serializes the organization's writes that judge its bounds, until their transaction ends: two
 * writes at the last place read the count one after the other, never both under it.
 */
export async function holdBounds(grant: Grant, tx: Executor): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`screens-bounds:${grant.organizationId}`}, 0))`,
  );
}

/** An organization's shown screens, and the bytes of every live file it keeps. */
export async function boundsOf(
  grant: Grant,
  tx: Executor = executor(),
): Promise<{ screens: number; bytes: number }> {
  const total = (rows: { bytes: number | null }[]) => rows[0]?.bytes ?? 0;
  // Every file counts while the store keeps it, whatever holds it: a live board, the archives until
  // their purge, a board's image removed until it leaves the store a day later. So writing, archiving
  // or removing, and writing again, cannot pass the 5 GB. One alone is left out: a screen's or a part's
  // former file, written over since, which only a version still holds.
  const [shownRows, screenRows, partRows, assetRows, fileRows, sheetRows, proposed] =
    await Promise.all([
      tx
        .select({ count: count() })
        .from(screens)
        .where(scoped(screens, grant, shown())),
      tx
        .select({ bytes: sum(screens.sizeBytes).mapWith(Number) })
        .from(screens)
        .where(scoped(screens, grant)),
      tx
        .select({ bytes: sum(screenParts.sizeBytes).mapWith(Number) })
        .from(screenParts)
        .where(scoped(screenParts, grant)),
      tx
        .select({ bytes: sum(screenAssets.sizeBytes).mapWith(Number) })
        .from(screenAssets)
        .where(scoped(screenAssets, grant)),
      tx
        .select({ bytes: sum(boardFiles.sizeBytes).mapWith(Number) })
        .from(boardFiles)
        .where(scoped(boardFiles, grant)),
      tx
        .select({ bytes: sum(variablesSheets.sizeBytes).mapWith(Number) })
        .from(variablesSheets)
        .where(scoped(variablesSheets, grant)),
      proposalsHook.get().bytes(grant, tx),
    ]);
  return {
    screens: shownRows[0]?.count ?? 0,
    bytes:
      total(screenRows) +
      total(partRows) +
      total(assetRows) +
      total(fileRows) +
      total(sheetRows) +
      proposed,
  };
}

/** A board's or a project's files leave the bounds with its archive: held under its entry's subject. */
export async function holdFilesUnder(
  grant: Grant,
  subjectId: string,
  where: { boardIds: readonly string[]; projectId?: string },
  tx: Executor,
): Promise<void> {
  if (where.boardIds.length > 0) {
    const boardIds = [...where.boardIds];
    await tx
      .update(boardFiles)
      .set({ heldBy: subjectId })
      .where(
        scoped(boardFiles, grant, inArray(boardFiles.boardId, boardIds), isNull(boardFiles.heldBy)),
      );
    await tx
      .update(screenParts)
      .set({ heldBy: subjectId })
      .where(
        scoped(
          screenParts,
          grant,
          inArray(screenParts.boardId, boardIds),
          isNull(screenParts.heldBy),
        ),
      );
  }
  if (where.projectId) {
    await tx
      .update(screenAssets)
      .set({ heldBy: subjectId })
      .where(
        scoped(
          screenAssets,
          grant,
          eq(screenAssets.projectId, where.projectId),
          isNull(screenAssets.heldBy),
        ),
      );
    await tx
      .update(variablesSheets)
      .set({ heldBy: subjectId })
      .where(
        scoped(
          variablesSheets,
          grant,
          eq(variablesSheets.projectId, where.projectId),
          isNull(variablesSheets.heldBy),
        ),
      );
  }
}

export async function releaseHeldFiles(
  grant: Grant,
  subjectId: string,
  tx: Executor,
): Promise<void> {
  for (const table of [boardFiles, screenParts, screenAssets, variablesSheets] as const)
    await tx
      .update(table)
      .set({ heldBy: null })
      .where(scoped(table, grant, eq(table.heldBy, subjectId)));
}
