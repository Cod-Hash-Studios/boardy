import { eq, inArray, sql } from "drizzle-orm";
import { oneOrNull } from "../../../db/returning";
import {
  type Executor,
  executor,
  type Grant,
  scoped,
  scopedValues,
  tenantFrom,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import { boardPreviews, pageSheets, pageTiles, sectionImages } from "../schema";
import type { SheetScreen } from "../sheet";

export async function previewsOf(
  grant: Grant,
  boardIds: readonly string[],
): Promise<{ boardId: string; imageKey: ObjectKey; drawnAt: Date; capturedAt: Date | null }[]> {
  if (boardIds.length === 0) return [];
  return executor()
    .select({
      boardId: boardPreviews.boardId,
      imageKey: boardPreviews.imageKey,
      drawnAt: boardPreviews.drawnAt,
      capturedAt: boardPreviews.capturedAt,
    })
    .from(boardPreviews)
    .where(scoped(boardPreviews, grant, inArray(boardPreviews.boardId, boardIds)));
}

/** The board's preview replaced; `captured` for one a person's browser sent, by the database's clock as the board's changes are. */
export async function upsertPreview(
  grant: Grant,
  boardId: string,
  imageKey: ObjectKey,
  tx: Executor,
  captured = false,
): Promise<Date> {
  const capturedAt = captured ? sql<Date>`now()` : null;
  const [row] = await tx
    .insert(boardPreviews)
    .values(scopedValues(grant, { boardId, imageKey, capturedAt }))
    .onConflictDoUpdate({
      target: boardPreviews.boardId,
      set: { imageKey, drawnAt: sql`now()`, capturedAt },
      setWhere: eq(boardPreviews.organizationId, grant.organizationId),
    })
    .returning({ drawnAt: boardPreviews.drawnAt });
  return row?.drawnAt ?? new Date();
}

/** Each page's far view, with what it shows of each screen. */
export async function sheetsOfPages(
  grant: Grant,
  pageIds: readonly string[],
  tx: Executor = executor(),
): Promise<{ pageId: string; boardId: string; screens: SheetScreen[]; drawnAt: Date }[]> {
  if (pageIds.length === 0) return [];
  return tx
    .select({
      pageId: pageSheets.pageId,
      boardId: pageSheets.boardId,
      screens: pageSheets.screens,
      drawnAt: pageSheets.drawnAt,
    })
    .from(pageSheets)
    .where(scoped(pageSheets, grant, inArray(pageSheets.pageId, pageIds)));
}

/** A page's far view replaced by the one just drawn. */
export async function upsertSheet(
  grant: Grant,
  sheet: { pageId: string; boardId: string; imageKey: ObjectKey; screens: SheetScreen[] },
  tx: Executor,
): Promise<void> {
  await tx
    .insert(pageSheets)
    .values(scopedValues(grant, sheet))
    .onConflictDoUpdate({
      target: pageSheets.pageId,
      set: { imageKey: sheet.imageKey, screens: sheet.screens, drawnAt: sql`now()` },
      setWhere: eq(pageSheets.organizationId, grant.organizationId),
    });
}

/** The tiles drawn of each page's far view, each with what it was drawn from. */
export async function tilesOfPages(
  grant: Grant,
  pageIds: readonly string[],
  tx: Executor = executor(),
): Promise<
  { pageId: string; level: number; col: number; row: number; digest: string; drawnAt: Date }[]
> {
  if (pageIds.length === 0) return [];
  return tx
    .select({
      pageId: pageTiles.pageId,
      level: pageTiles.level,
      col: pageTiles.col,
      row: pageTiles.row,
      digest: pageTiles.digest,
      drawnAt: pageTiles.drawnAt,
    })
    .from(pageTiles)
    .where(scoped(pageTiles, grant, inArray(pageTiles.pageId, pageIds)));
}

/** A tile replaced by the one just drawn. */
export async function upsertTile(
  grant: Grant,
  tile: {
    pageId: string;
    boardId: string;
    level: number;
    col: number;
    row: number;
    imageKey: ObjectKey;
    digest: string;
  },
  tx: Executor,
): Promise<void> {
  await tx
    .insert(pageTiles)
    .values(scopedValues(grant, tile))
    .onConflictDoUpdate({
      target: [pageTiles.pageId, pageTiles.level, pageTiles.col, pageTiles.row],
      set: { imageKey: tile.imageKey, digest: tile.digest, drawnAt: sql`now()` },
      setWhere: eq(pageTiles.organizationId, grant.organizationId),
    });
}

/** A tile no screen lies on any more, dropped: its picture leaves with the store's next sweep. */
export async function dropTile(
  grant: Grant,
  tile: { pageId: string; level: number; col: number; row: number },
  tx: Executor,
): Promise<void> {
  await tx
    .delete(pageTiles)
    .where(
      scoped(
        pageTiles,
        grant,
        eq(pageTiles.pageId, tile.pageId),
        eq(pageTiles.level, tile.level),
        eq(pageTiles.col, tile.col),
        eq(pageTiles.row, tile.row),
      ),
    );
}

/** A far view's tile found from a signed address: of that board, in a live organization. */
export async function tileOfAddress(
  organizationId: string,
  boardId: string,
  tile: { pageId: string; level: number; col: number; row: number },
): Promise<{ imageKey: ObjectKey; drawnAt: Date } | null> {
  return oneOrNull(
    executor()
      .select({ imageKey: pageTiles.imageKey, drawnAt: pageTiles.drawnAt })
      .from(pageTiles)
      .where(
        tenantFrom(
          "screens-address",
          pageTiles,
          eq(pageTiles.organizationId, organizationId),
          eq(pageTiles.boardId, boardId),
          eq(pageTiles.pageId, tile.pageId),
          eq(pageTiles.level, tile.level),
          eq(pageTiles.col, tile.col),
          eq(pageTiles.row, tile.row),
        ),
      )
      .limit(1),
  );
}

/** A page's far view found from a signed address: of that board, in a live organization. */
export async function sheetOfAddress(
  organizationId: string,
  boardId: string,
  pageId: string,
): Promise<{ imageKey: ObjectKey; drawnAt: Date } | null> {
  return oneOrNull(
    executor()
      .select({ imageKey: pageSheets.imageKey, drawnAt: pageSheets.drawnAt })
      .from(pageSheets)
      .where(
        tenantFrom(
          "screens-address",
          pageSheets,
          eq(pageSheets.organizationId, organizationId),
          eq(pageSheets.boardId, boardId),
          eq(pageSheets.pageId, pageId),
        ),
      )
      .limit(1),
  );
}

export async function previewOfAddress(
  organizationId: string,
  boardId: string,
): Promise<{ imageKey: ObjectKey } | null> {
  return oneOrNull(
    executor()
      .select({ imageKey: boardPreviews.imageKey })
      .from(boardPreviews)
      .where(
        tenantFrom(
          "screens-address",
          boardPreviews,
          eq(boardPreviews.organizationId, organizationId),
          eq(boardPreviews.boardId, boardId),
        ),
      )
      .limit(1),
  );
}

export async function findSectionImage(
  grant: Grant,
  nodeId: string,
): Promise<{ imageKey: ObjectKey; digest: string; width: number; drawnAt: Date } | null> {
  return oneOrNull(
    executor()
      .select({
        imageKey: sectionImages.imageKey,
        digest: sectionImages.digest,
        width: sectionImages.width,
        drawnAt: sectionImages.drawnAt,
      })
      .from(sectionImages)
      .where(scoped(sectionImages, grant, eq(sectionImages.nodeId, nodeId)))
      .limit(1),
  );
}

export async function sectionImageOfAddress(
  organizationId: string,
  boardId: string,
  nodeId: string,
): Promise<{ imageKey: ObjectKey } | null> {
  return oneOrNull(
    executor()
      .select({ imageKey: sectionImages.imageKey })
      .from(sectionImages)
      .where(
        tenantFrom(
          "screens-address",
          sectionImages,
          eq(sectionImages.organizationId, organizationId),
          eq(sectionImages.boardId, boardId),
          eq(sectionImages.nodeId, nodeId),
        ),
      )
      .limit(1),
  );
}

export async function upsertSectionImage(
  grant: Grant,
  values: { nodeId: string; boardId: string; imageKey: ObjectKey; digest: string; width: number },
  tx: Executor,
): Promise<void> {
  await tx
    .insert(sectionImages)
    .values(scopedValues(grant, values))
    .onConflictDoUpdate({
      target: sectionImages.nodeId,
      set: {
        imageKey: values.imageKey,
        digest: values.digest,
        width: values.width,
        drawnAt: sql`now()`,
      },
      setWhere: eq(sectionImages.organizationId, grant.organizationId),
    });
}
