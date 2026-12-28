import type { BoardHeld } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import type { ScreenWarningDTO } from "@app/types/modules/screens/dto";
import { asc, count, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { one, oneOrNull } from "../../../db/returning";
import { bumpRevision } from "../../../db/revision";
import {
  type Executor,
  executor,
  type Grant,
  locked,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import type { Loads } from "../html";
import type { FileIds } from "../ids";
import { screens } from "../schema";
import type { ScreenDrawing } from "./drawings";
import { SCREEN_COLUMNS, type ScreenRow, shown } from "./shared";

export async function findScreen(
  grant: Grant,
  id: string,
  tx: Executor = executor(),
): Promise<ScreenRow | null> {
  return oneOrNull(
    tx
      .select(SCREEN_COLUMNS)
      .from(screens)
      .where(scoped(screens, grant, eq(screens.id, id)))
      .limit(1),
  );
}

/** A screen the board shows, by its id. */
export async function findShownScreen(
  grant: Grant,
  boardId: string,
  id: string,
  tx: Executor = executor(),
): Promise<ScreenRow | null> {
  return oneOrNull(
    tx
      .select(SCREEN_COLUMNS)
      .from(screens)
      .where(scoped(screens, grant, eq(screens.id, id), eq(screens.boardId, boardId), shown()))
      .limit(1),
  );
}

export async function lockScreen(
  grant: Grant,
  id: string,
  tx: Executor,
): Promise<ScreenRow | null> {
  return oneOrNull(
    locked(
      screens,
      tx
        .select(SCREEN_COLUMNS)
        .from(screens)
        .where(scoped(screens, grant, eq(screens.id, id)))
        .limit(1),
    ),
  );
}

/** The shown screen at a path, locked: one waiting in the archives is never the one a write means. */
export async function lockScreenAt(
  grant: Grant,
  boardId: string,
  path: string,
  tx: Executor,
): Promise<ScreenRow | null> {
  return oneOrNull(
    locked(
      screens,
      tx
        .select(SCREEN_COLUMNS)
        .from(screens)
        .where(
          scoped(screens, grant, eq(screens.boardId, boardId), eq(screens.path, path), shown()),
        )
        .limit(1),
    ),
  );
}

/** A shown screen at a path. */
export async function findScreenAt(
  grant: Grant,
  boardId: string,
  path: string,
  tx: Executor = executor(),
): Promise<ScreenRow | null> {
  return oneOrNull(
    tx
      .select(SCREEN_COLUMNS)
      .from(screens)
      .where(scoped(screens, grant, eq(screens.boardId, boardId), eq(screens.path, path), shown()))
      .limit(1),
  );
}

/** A shown screen at a path, found from a signed address, in a live organization alone. */
export async function screenOfAddress(
  organizationId: string,
  boardId: string,
  path: string,
): Promise<ScreenRow | null> {
  return oneOrNull(
    executor()
      .select(SCREEN_COLUMNS)
      .from(screens)
      .where(
        tenantFrom(
          "screens-address",
          screens,
          eq(screens.organizationId, organizationId),
          eq(screens.boardId, boardId),
          eq(screens.path, path),
          shown(),
        ),
      )
      .limit(1),
  );
}

/** Shown screens of some pages, in the board's order: top to bottom, then left to right. */
export async function screensOfPages(
  grant: Grant,
  pageIds: readonly string[],
  tx: Executor = executor(),
): Promise<ScreenRow[]> {
  if (pageIds.length === 0) return [];
  return tx
    .select(SCREEN_COLUMNS)
    .from(screens)
    .where(scoped(screens, grant, inArray(screens.pageId, pageIds), shown()))
    .orderBy(asc(screens.y), asc(screens.x), asc(screens.id));
}

export async function screensOfBoard(
  grant: Grant,
  boardId: string,
  tx: Executor = executor(),
  paths?: readonly string[],
): Promise<ScreenRow[]> {
  return tx
    .select(SCREEN_COLUMNS)
    .from(screens)
    .where(
      scoped(
        screens,
        grant,
        eq(screens.boardId, boardId),
        paths ? inArray(screens.path, [...paths]) : undefined,
        shown(),
      ),
    )
    .orderBy(asc(screens.pageId), asc(screens.y), asc(screens.x), asc(screens.id));
}

/** The board's shown screens that name one of these parts. */
export async function screensIncluding(
  grant: Grant,
  boardId: string,
  paths: readonly string[],
  tx: Executor = executor(),
): Promise<ScreenRow[]> {
  return tx
    .select(SCREEN_COLUMNS)
    .from(screens)
    .where(
      scoped(
        screens,
        grant,
        eq(screens.boardId, boardId),
        sql`${screens.parts} ?| array[${sql.join(
          paths.map((path) => sql`${path}`),
          sql`, `,
        )}]::text[]`,
        shown(),
      ),
    )
    .orderBy(asc(screens.path));
}

export async function screensById(
  grant: Grant,
  ids: readonly string[],
  tx: Executor = executor(),
): Promise<ScreenRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select(SCREEN_COLUMNS)
    .from(screens)
    .where(scoped(screens, grant, inArray(screens.id, ids), shown()));
}

/**
 * The drawn screens each board was last written in, `BOARD_LIMITS.covers` a board, the last first, in
 * one statement (PRJ-08).
 */
export async function coversOf(grant: Grant, boardIds: readonly string[]): Promise<ScreenRow[]> {
  if (boardIds.length === 0) return [];
  const ranked = executor()
    .select({
      id: screens.id,
      rank: sql<number>`row_number() over (partition by ${screens.boardId} order by ${screens.writtenAt} desc, ${screens.id})`.as(
        "rank",
      ),
    })
    .from(screens)
    .where(
      scoped(
        screens,
        grant,
        inArray(screens.boardId, boardIds),
        isNotNull(screens.imageDrawnAt),
        shown(),
      ),
    )
    .as("ranked");
  return executor()
    .select(SCREEN_COLUMNS)
    .from(screens)
    .innerJoin(ranked, eq(ranked.id, screens.id))
    .where(scoped(screens, grant, lte(ranked.rank, BOARD_LIMITS.covers)))
    .orderBy(asc(screens.boardId), asc(ranked.rank));
}

/** The screens each board shows, in one statement (PRJ-08). */
export async function countScreensOfBoards(
  grant: Grant,
  boardIds: readonly string[],
): Promise<Map<string, number>> {
  if (boardIds.length === 0) return new Map();
  const rows = await executor()
    .select({ boardId: screens.boardId, count: count() })
    .from(screens)
    .where(scoped(screens, grant, inArray(screens.boardId, boardIds), shown()))
    .groupBy(screens.boardId);
  return new Map(rows.map((row) => [row.boardId, row.count]));
}

export async function insertScreen(
  grant: Grant,
  {
    drawing,
    ...values
  }: {
    /** A copy's, drawn before its rows are written: an arrow of its page names it (BRD-47). */
    id?: string;
    boardId: string;
    pageId: string;
    parentNodeId: string | null;
    /** A copy's; a screen just written has none. */
    held?: BoardHeld | null;
    title: string;
    path: string;
    fileKey: ObjectKey;
    fileSha256: string;
    sizeBytes: number;
    warnings: ScreenWarningDTO[];
    parts: string[];
    loads: Loads | null;
    fileIds: FileIds | null;
    x: number;
    y: number;
    w: number;
    h: number;
    frameH: number;
    /** A copy's; a screen just written starts nothing. */
    starts?: boolean;
    writtenByAgentLinkId: string | null;
    /** The page revision its creation raised: a stale remove of its holder sees it. */
    placeChangedIn: number;
    /** A copy's, its images its own; a screen just written is drawn. */
    drawing?: ScreenDrawing;
  },
  tx: Executor,
): Promise<ScreenRow> {
  return one(
    tx
      .insert(screens)
      .values(scopedValues(grant, { ...values, ...drawing }))
      .returning(SCREEN_COLUMNS),
    "the screen inserted",
  );
}

export async function rewriteScreen(
  grant: Grant,
  id: string,
  values: {
    fileKey: ObjectKey;
    fileSha256: string;
    sizeBytes: number;
    warnings: ScreenWarningDTO[];
    parts: string[];
    loads: Loads | null;
    fileIds: FileIds;
    title?: string;
    writtenByAgentLinkId: string | null;
  },
  tx: Executor,
): Promise<ScreenRow> {
  return one(
    tx
      .update(screens)
      .set({
        ...values,
        writtenAt: sql`now()`,
        revision: bumpRevision(screens.revision),
        contentRevision: bumpRevision(screens.contentRevision),
      })
      .where(scoped(screens, grant, eq(screens.id, id)))
      .returning(SCREEN_COLUMNS),
    "the screen the write holds locked",
  );
}

/**
 * A screen's file written again with an id more: what it shows is the same, so neither its frame
 * nor its image is made again, and no revision moves.
 */
export async function setFileIds(
  grant: Grant,
  id: string,
  values: {
    fileKey: ObjectKey;
    fileSha256: string;
    sizeBytes: number;
    loads: Loads;
    fileIds: FileIds;
  },
  tx: Executor,
): Promise<void> {
  await tx
    .update(screens)
    .set(values)
    .where(scoped(screens, grant, eq(screens.id, id)));
}

/** Screens whose part changed: written again as far as a frame and its image are concerned. */
export async function touchScreens(
  grant: Grant,
  ids: readonly string[],
  tx: Executor,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(screens)
    .set({
      writtenAt: sql`now()`,
      revision: bumpRevision(screens.revision),
      contentRevision: bumpRevision(screens.contentRevision),
    })
    .where(scoped(screens, grant, inArray(screens.id, [...ids])));
}

/** A screen's title, its path, its height, or its page with the holder and the stamp its place takes there. */
export async function changeScreenRow(
  grant: Grant,
  id: string,
  change: {
    title?: string;
    path?: string;
    pageId?: string;
    parentNodeId?: string | null;
    placeChangedIn?: number;
    frameH?: number;
    h?: number;
    starts?: boolean;
  },
  tx: Executor,
): Promise<void> {
  await tx
    .update(screens)
    .set({ ...change, revision: bumpRevision(screens.revision) })
    .where(scoped(screens, grant, eq(screens.id, id)));
}

/** No screen of the page starts its prototype any more, those in the archives included. */
export async function clearStart(grant: Grant, pageId: string, tx: Executor): Promise<void> {
  await tx
    .update(screens)
    .set({ starts: false })
    .where(scoped(screens, grant, eq(screens.pageId, pageId), eq(screens.starts, true)));
}

export async function setScreenArchived(
  grant: Grant,
  id: string,
  archived: boolean,
  tx: Executor,
  /**
   * A restore's page revision: back from the archives, its place was changed by another. Its section
   * null when that one is gone: the screen comes back on the page itself.
   */
  back: { placeChangedIn?: number; parentNodeId?: null } = {},
): Promise<void> {
  await tx
    .update(screens)
    .set({
      archivedAt: archived ? sql`now()` : null,
      heldBy: null,
      ...back,
      revision: bumpRevision(screens.revision),
    })
    .where(scoped(screens, grant, eq(screens.id, id)));
}

/** Its file's references go with it (their key cascades). */
export async function deleteScreenRow(grant: Grant, id: string, tx: Executor): Promise<void> {
  await tx.delete(screens).where(scoped(screens, grant, eq(screens.id, id)));
}

/** Every path of a board but those of its screens archived one by one: shown, or waiting with what holds them. */
export async function pathsOfBoard(
  grant: Grant,
  boardId: string,
  tx: Executor,
): Promise<Set<string>> {
  const rows = await tx
    .select({ path: screens.path })
    .from(screens)
    .where(scoped(screens, grant, eq(screens.boardId, boardId), isNull(screens.archivedAt)));
  return new Set(rows.map((row) => row.path));
}

export async function setScreenPath(
  grant: Grant,
  id: string,
  path: string,
  tx: Executor,
): Promise<void> {
  await tx
    .update(screens)
    .set({ path })
    .where(scoped(screens, grant, eq(screens.id, id)));
}
