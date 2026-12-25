import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { olderThan } from "../../../db/age";
import { one, oneOrNull } from "../../../db/returning";
import {
  crossTenant,
  type Executor,
  executor,
  type Grant,
  grantAccess,
  locked,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import { boardFiles } from "../schema";

declare module "../../../db/tenant" {
  interface GrantReasons {
    "screens-board-files-sweep": "the cleanup deletes a board's image no object names, under its board's lock, in the organization its own row names";
  }
  interface CrossTenantReasons {
    "screens-board-files-sweep": {
      kind: "retention";
      why: "the cleanup finds, in every organization, the boards' images no object has named for 24 hours";
    };
  }
}

export async function insertBoardFile(
  grant: Grant,
  values: { boardId: string; fileKey: ObjectKey; mediaType: string; sizeBytes: number },
  tx: Executor,
): Promise<{ id: string }> {
  return one(
    tx.insert(boardFiles).values(scopedValues(grant, values)).returning({ id: boardFiles.id }),
    "the board's file inserted",
  );
}

export async function boardFilesByKey(
  grant: Grant,
  boardId: string,
  keys: readonly string[],
): Promise<{ id: string; fileKey: ObjectKey; mediaType: string; sizeBytes: number }[]> {
  if (keys.length === 0) return [];
  return executor()
    .select({
      id: boardFiles.id,
      fileKey: boardFiles.fileKey,
      mediaType: boardFiles.mediaType,
      sizeBytes: boardFiles.sizeBytes,
    })
    .from(boardFiles)
    .where(
      scoped(
        boardFiles,
        grant,
        eq(boardFiles.boardId, boardId),
        inArray(boardFiles.fileKey, keys as ObjectKey[]),
      ),
    );
}

export async function boardFileOfAddress(
  organizationId: string,
  boardId: string,
  id: string,
): Promise<{ fileKey: ObjectKey; mediaType: string; sizeBytes: number } | null> {
  return oneOrNull(
    executor()
      .select({
        fileKey: boardFiles.fileKey,
        mediaType: boardFiles.mediaType,
        sizeBytes: boardFiles.sizeBytes,
      })
      .from(boardFiles)
      .where(
        tenantFrom(
          "screens-address",
          boardFiles,
          eq(boardFiles.organizationId, organizationId),
          eq(boardFiles.boardId, boardId),
          eq(boardFiles.id, id),
        ),
      )
      .limit(1),
  );
}

/** A board's images, each with whether it counts now and whether an object of a live page names it. */
export async function boardFilesOf(
  grant: Grant,
  boardId: string,
  tx: Executor,
): Promise<{ id: string; fileKey: ObjectKey; sizeBytes: number; counts: boolean }[]> {
  return tx
    .select({
      id: boardFiles.id,
      fileKey: boardFiles.fileKey,
      sizeBytes: boardFiles.sizeBytes,
      counts: sql<boolean>`(${boardFiles.unusedSince} is null or not ${boardFiles.placed})`,
    })
    .from(boardFiles)
    .where(scoped(boardFiles, grant, eq(boardFiles.boardId, boardId), isNull(boardFiles.heldBy)));
}

/** A board's image by its key, locked for the batch that places it. */
export async function lockBoardFile(
  grant: Grant,
  boardId: string,
  fileKey: string,
  tx: Executor,
): Promise<{ id: string; sizeBytes: number; counts: boolean } | null> {
  return oneOrNull(
    locked(
      boardFiles,
      tx
        .select({
          id: boardFiles.id,
          sizeBytes: boardFiles.sizeBytes,
          counts: sql<boolean>`(${boardFiles.unusedSince} is null or not ${boardFiles.placed})`,
        })
        .from(boardFiles)
        .where(
          scoped(
            boardFiles,
            grant,
            eq(boardFiles.boardId, boardId),
            sql`${boardFiles.fileKey} = ${fileKey}`,
            isNull(boardFiles.heldBy),
          ),
        )
        .limit(1),
    ),
  );
}

/** Named by an object of a live page (`used`), or no longer (`unused`, from now on). */
export async function markBoardFiles(
  grant: Grant,
  boardId: string,
  used: ReadonlySet<string>,
  tx: Executor,
): Promise<void> {
  const keys = [...used];
  if (keys.length > 0)
    await tx
      .update(boardFiles)
      .set({ unusedSince: null, placed: true })
      .where(
        scoped(
          boardFiles,
          grant,
          eq(boardFiles.boardId, boardId),
          inArray(sql`${boardFiles.fileKey}`, keys),
          sql`${boardFiles.unusedSince} is not null`,
        ),
      );
  await tx
    .update(boardFiles)
    .set({ unusedSince: sql`now()` })
    .where(
      scoped(
        boardFiles,
        grant,
        eq(boardFiles.boardId, boardId),
        isNull(boardFiles.unusedSince),
        keys.length > 0 ? sql`not (${inArray(sql`${boardFiles.fileKey}`, keys)})` : undefined,
      ),
    );
}

/** Boards' images no object of a live page has named for 24 hours, in every organization, oldest first. */
export async function unusedBoardFiles(
  after: { id: string } | null,
  limit: number,
): Promise<{ id: string; organizationId: string; boardId: string; fileKey: string }[]> {
  return executor()
    .select({
      id: boardFiles.id,
      organizationId: boardFiles.organizationId,
      boardId: boardFiles.boardId,
      fileKey: boardFiles.fileKey,
    })
    .from(boardFiles)
    .where(
      crossTenant(
        "screens-board-files-sweep",
        olderThan(boardFiles.unusedSince, { hours: 24 }),
        after ? sql`${boardFiles.id} > ${after.id}` : undefined,
      ),
    )
    .orderBy(asc(boardFiles.id))
    .limit(limit);
}

/** The grant the sweep acts in, the organization its candidate row names. */
export function grantOfSweep(organizationId: string): Grant {
  return grantAccess(organizationId, "screens-board-files-sweep");
}

/** Deletes a board's image still unused for 24 hours; the store's sweep then takes its object. */
export async function deleteUnusedBoardFile(
  grant: Grant,
  id: string,
  tx: Executor,
): Promise<boolean> {
  const rows = await tx
    .delete(boardFiles)
    .where(
      scoped(
        boardFiles,
        grant,
        eq(boardFiles.id, id),
        olderThan(boardFiles.unusedSince, { hours: 24 }),
      ),
    )
    .returning({ id: boardFiles.id });
  return rows.length > 0;
}

/** A board's image named by an object of a live page from now on. */
export async function markBoardFileUsed(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx
    .update(boardFiles)
    .set({ unusedSince: null, placed: true })
    .where(scoped(boardFiles, grant, eq(boardFiles.id, id)));
}
