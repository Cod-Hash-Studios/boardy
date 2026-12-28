import type { VersionKind } from "@app/types/modules/versions/enums";
import { VERSION_LIMITS } from "@app/types/modules/versions/limits";
import { and, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { latestFirst } from "../../db/keyset";
import { one, oneOrNull } from "../../db/returning";
import { user } from "../../db/schema/auth";
import { type Executor, executor, type Grant, scoped, scopedValues } from "../../db/tenant";
import type { VersionPlace } from "../screens";
import type { Baseline } from "./delivery";
import { boardVersionErasures, boardVersions } from "./schema";
import type { VersionSnapshot } from "./snapshot";

const VERSION_COLUMNS = {
  id: boardVersions.id,
  boardId: boardVersions.boardId,
  kind: boardVersions.kind,
  name: boardVersions.name,
  madeByUserId: boardVersions.madeByUserId,
  madeByName: user.name,
  madeByEmail: user.email,
  agentName: boardVersions.agentName,
  screensChanged: boardVersions.screensChanged,
  createdAt: boardVersions.createdAt,
};
export type VersionRow = {
  id: string;
  boardId: string;
  kind: VersionKind;
  name: string | null;
  madeByUserId: string | null;
  madeByName: string | null;
  madeByEmail: string | null;
  agentName: string | null;
  screensChanged: number;
  createdAt: Date;
};

/** Listed and read while it lives: a named one always, an automatic one until it expires (HIS-07). */
const alive = () => or(isNull(boardVersions.expiresAt), gt(boardVersions.expiresAt, sql`now()`));

/** A board's history, the newest first (HIS-01). */
export async function versionsOfBoard(
  grant: Grant,
  boardId: string,
  tx: Executor = executor(),
): Promise<VersionRow[]> {
  return tx
    .select(VERSION_COLUMNS)
    .from(boardVersions)
    .leftJoin(user, eq(user.id, boardVersions.madeByUserId))
    .where(scoped(boardVersions, grant, eq(boardVersions.boardId, boardId), alive()))
    .orderBy(...latestFirst(boardVersions.createdAt, boardVersions.id))
    .limit(VERSION_LIMITS.listed);
}

/** The same with one screen as each held it, `null` where it was not there: the whole stays unread. */
export async function versionsOfScreen(
  grant: Grant,
  boardId: string,
  screenId: string,
  limit: number,
  tx: Executor = executor(),
): Promise<(VersionRow & { place: VersionPlace | null })[]> {
  return tx
    .select({
      ...VERSION_COLUMNS,
      place: sql<VersionPlace | null>`jsonb_path_query_first(${boardVersions.snapshot}, '$.screens[*] ? (@.id == $id)', jsonb_build_object('id', ${screenId}::text))`,
    })
    .from(boardVersions)
    .leftJoin(user, eq(user.id, boardVersions.madeByUserId))
    .where(scoped(boardVersions, grant, eq(boardVersions.boardId, boardId), alive()))
    .orderBy(...latestFirst(boardVersions.createdAt, boardVersions.id))
    .limit(limit);
}

export async function findVersion(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<(VersionRow & { snapshot: VersionSnapshot }) | null> {
  return oneOrNull(
    tx
      .select({ ...VERSION_COLUMNS, snapshot: boardVersions.snapshot })
      .from(boardVersions)
      .leftJoin(user, eq(user.id, boardVersions.madeByUserId))
      .where(scoped(boardVersions, grant, eq(boardVersions.id, id), alive()))
      .limit(1),
  );
}

/** The board's newest version, with what it holds: what the next is counted against. */
export async function latestVersion(
  grant: Grant,
  boardId: string,
  tx: Executor = executor(),
): Promise<{ createdAt: Date; expiresAt: Date | null; snapshot: VersionSnapshot } | null> {
  return oneOrNull(
    tx
      .select({
        createdAt: boardVersions.createdAt,
        expiresAt: boardVersions.expiresAt,
        snapshot: boardVersions.snapshot,
      })
      .from(boardVersions)
      .where(scoped(boardVersions, grant, eq(boardVersions.boardId, boardId)))
      .orderBy(...latestFirst(boardVersions.createdAt, boardVersions.id))
      .limit(1),
  );
}

export async function insertVersion(
  grant: Grant,
  values: {
    boardId: string;
    kind: VersionKind;
    name: string | null;
    madeByUserId: string | null;
    agentLinkId: string | null;
    agentName: string | null;
    snapshot: VersionSnapshot;
    screensChanged: number;
    expiresAt: Date | null;
    createdAt?: Date;
  },
  tx: Executor,
): Promise<string> {
  const row = await one(
    tx
      .insert(boardVersions)
      .values(scopedValues(grant, values))
      .returning({ id: boardVersions.id }),
    "an insert answers its row",
  );
  return row.id;
}

/** The board's newest delivery (HIS-08): what its screens were when each was last delivered. */
export async function findBaseline(
  grant: Grant,
  boardId: string,
  tx: Executor = executor(),
): Promise<Baseline | null> {
  const row = await oneOrNull(
    tx
      .select({ baseline: sql<Baseline | null>`${boardVersions.snapshot} -> 'baseline'` })
      .from(boardVersions)
      .where(
        scoped(
          boardVersions,
          grant,
          eq(boardVersions.boardId, boardId),
          eq(boardVersions.kind, "delivered"),
        ),
      )
      .orderBy(...latestFirst(boardVersions.createdAt, boardVersions.id))
      .limit(1),
  );
  return row?.baseline ?? null;
}

/** The deliveries a new one carries on leave at that date, as an automatic version does. */
export async function letDeliveriesGo(
  grant: Grant,
  boardId: string,
  expiresAt: Date,
  tx: Executor,
): Promise<void> {
  await tx
    .update(boardVersions)
    .set({ expiresAt })
    .where(
      scoped(
        boardVersions,
        grant,
        eq(boardVersions.boardId, boardId),
        and(eq(boardVersions.kind, "delivered"), isNull(boardVersions.expiresAt)),
      ),
    );
}

/** The board's automatic versions past their days, deleted: their ids, whose files are released. */
export async function deleteExpiredVersions(
  grant: Grant,
  boardId: string,
  tx: Executor,
): Promise<string[]> {
  const rows = await tx
    .delete(boardVersions)
    .where(
      scoped(
        boardVersions,
        grant,
        eq(boardVersions.boardId, boardId),
        and(isNotNull(boardVersions.expiresAt), lte(boardVersions.expiresAt, sql`now()`)),
      ),
    )
    .returning({ id: boardVersions.id });
  return rows.map((row) => row.id);
}

/** What was deleted for good on a board: left out of every version of it. */
export async function erasedOf(
  grant: Grant,
  boardId: string,
  tx: Executor = executor(),
): Promise<Set<string>> {
  const rows = await tx
    .select({ subjectId: boardVersionErasures.subjectId })
    .from(boardVersionErasures)
    .where(scoped(boardVersionErasures, grant, eq(boardVersionErasures.boardId, boardId)));
  return new Set(rows.map((row) => row.subjectId));
}

export async function insertErasure(
  grant: Grant,
  boardId: string,
  subjectId: string,
  tx: Executor,
): Promise<void> {
  await tx
    .insert(boardVersionErasures)
    .values(scopedValues(grant, { boardId, subjectId }))
    .onConflictDoNothing();
}
