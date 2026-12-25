import { asc, eq, isNull, sql } from "drizzle-orm";
import { latestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { type Executor, executor, type Grant, scoped, scopedValues } from "../../db/tenant";
import { type ChangedFile, designChanges, designOrigins } from "./schema";

export async function insertChange(
  grant: Grant,
  values: { boardId: string; files: ChangedFile[] },
  tx: Executor,
): Promise<string> {
  const row = await one(
    tx
      .insert(designChanges)
      .values(scopedValues(grant, values))
      .returning({ id: designChanges.id }),
    "the change inserted",
  );
  return row.id;
}

export async function findChange(grant: Grant, id: string) {
  return oneOrNull(
    executor()
      .select({
        boardId: designChanges.boardId,
        files: designChanges.files,
        undoneAt: designChanges.undoneAt,
      })
      .from(designChanges)
      .where(scoped(designChanges, grant, eq(designChanges.id, id))),
  );
}

/** The board's last change not undone. */
export async function lastChange(grant: Grant, boardId: string) {
  return oneOrNull(
    executor()
      .select({
        id: designChanges.id,
        files: sql<number>`jsonb_array_length(${designChanges.files})`,
        /** It wrote the project's sheet itself. */
        sheet: sql<boolean>`${designChanges.files} @> '[{"path": "variables.css"}]'::jsonb`,
        createdAt: designChanges.createdAt,
      })
      .from(designChanges)
      .where(
        scoped(
          designChanges,
          grant,
          eq(designChanges.boardId, boardId),
          isNull(designChanges.undoneAt),
        ),
      )
      .orderBy(...latestFirst(designChanges.createdAt, designChanges.id))
      .limit(1),
  );
}

/** Marks it undone; `false` when it was already, by one that came first. */
export async function markUndone(grant: Grant, id: string, tx: Executor): Promise<boolean> {
  const rows = await tx
    .update(designChanges)
    .set({ undoneAt: sql`now()` })
    .where(scoped(designChanges, grant, eq(designChanges.id, id), isNull(designChanges.undoneAt)))
    .returning({ id: designChanges.id });
  return rows.length > 0;
}

/** What a board took under each path, the last taken first. */
export async function originsOf(grant: Grant, boardId: string) {
  return executor()
    .select({
      path: designOrigins.path,
      sourceBoardId: designOrigins.sourceBoardId,
      sha256: designOrigins.sha256,
      replacedSha256: designOrigins.replacedSha256,
    })
    .from(designOrigins)
    .where(scoped(designOrigins, grant, eq(designOrigins.boardId, boardId)))
    .orderBy(asc(designOrigins.path), ...latestFirst(designOrigins.takenAt, designOrigins.id));
}

/** Says where some of a board's components come from, beside what was said of them before. */
export async function keepOrigins(
  grant: Grant,
  origins: readonly {
    boardId: string;
    path: string;
    sourceBoardId: string;
    sha256: string;
    replacedSha256: string | null;
  }[],
  tx: Executor,
): Promise<void> {
  if (origins.length === 0) return;
  await tx
    .insert(designOrigins)
    .values(origins.map((origin) => scopedValues(grant, origin)))
    .onConflictDoUpdate({
      target: [
        designOrigins.organizationId,
        designOrigins.boardId,
        designOrigins.path,
        designOrigins.sha256,
      ],
      set: {
        sourceBoardId: sql`excluded.source_board_id`,
        replacedSha256: sql`coalesce(${designOrigins.replacedSha256}, excluded.replaced_sha256)`,
        takenAt: sql`excluded.taken_at`,
      },
      setWhere: eq(designOrigins.organizationId, grant.organizationId),
    });
}
