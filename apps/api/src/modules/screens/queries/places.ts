import type { BoardHeld } from "@app/types/modules/boards/dto";
import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { bumpRevision } from "../../../db/revision";
import { type Executor, type Grant, locked, scoped } from "../../../db/tenant";
import { screens } from "../schema";
import { shown } from "./shared";

/** The places of the shown screens a page or one of its zones or sections holds itself. */
export async function placesIn(
  grant: Grant,
  pageId: string,
  parentNodeId: string | null,
  tx: Executor,
): Promise<{ x: number; y: number; w: number; h: number }[]> {
  return tx
    .select({ x: screens.x, y: screens.y, w: screens.w, h: screens.h })
    .from(screens)
    .where(
      scoped(
        screens,
        grant,
        eq(screens.pageId, pageId),
        parentNodeId === null
          ? isNull(screens.parentNodeId)
          : eq(screens.parentNodeId, parentNodeId),
        shown(),
      ),
    );
}

/** A batch's absolute place for one screen of a page, or its groups, lock and layer; `false` when it is gone (BRD-04). */
export async function placeScreen(
  grant: Grant,
  pageId: string,
  id: string,
  place:
    | { x: number; y: number; w?: number; h?: number; parentNodeId?: string | null }
    | { held: BoardHeld | null },
  placeChangedIn: number,
  tx: Executor,
): Promise<boolean> {
  const rows = await tx
    .update(screens)
    .set({ ...place, placeChangedIn, revision: bumpRevision(screens.revision) })
    .where(scoped(screens, grant, eq(screens.id, id), eq(screens.pageId, pageId), shown()))
    .returning({ id: screens.id });
  return rows.length > 0;
}

/** The screens a zone or a section holds itself, handed to `toParentId` (`null`: the page), each at its place. */
export async function reparentScreensOf(
  grant: Grant,
  pageId: string,
  holderId: string,
  toParentId: string | null,
  placeChangedIn: number,
  tx: Executor,
): Promise<void> {
  await tx
    .update(screens)
    .set({ parentNodeId: toParentId, placeChangedIn, revision: bumpRevision(screens.revision) })
    .where(
      scoped(
        screens,
        grant,
        eq(screens.pageId, pageId),
        eq(screens.parentNodeId, holderId),
        shown(),
      ),
    );
}

/** A zone or a section moved: the screens it holds, at any depth, follow by the same offset. */
export async function shiftScreensIn(
  grant: Grant,
  pageId: string,
  nodeIds: readonly string[],
  dx: number,
  dy: number,
  placeChangedIn: number,
  tx: Executor,
): Promise<void> {
  if (nodeIds.length === 0 || (dx === 0 && dy === 0)) return;
  await tx
    .update(screens)
    .set({
      x: sql`${screens.x} + ${dx}`,
      y: sql`${screens.y} + ${dy}`,
      placeChangedIn,
      revision: bumpRevision(screens.revision),
    })
    .where(
      scoped(
        screens,
        grant,
        eq(screens.pageId, pageId),
        inArray(screens.parentNodeId, nodeIds),
        shown(),
      ),
    );
}

/** Locks a page's shown screens a batch names, down their rank, before it changes them. */
export async function lockScreensOfPage(
  grant: Grant,
  pageId: string,
  tx: Executor,
): Promise<ScreenStampRow[]> {
  return locked(
    screens,
    tx
      .select(SCREEN_STAMPS)
      .from(screens)
      .where(scoped(screens, grant, eq(screens.pageId, pageId), shown()))
      .orderBy(asc(screens.id)),
  );
}

const SCREEN_STAMPS = {
  id: screens.id,
  parentNodeId: screens.parentNodeId,
  held: screens.held,
  placeChangedIn: screens.placeChangedIn,
};

export type ScreenStampRow = {
  id: string;
  parentNodeId: string | null;
  held: BoardHeld | null;
  placeChangedIn: number;
};

/**
 * A page's shown screens, each with its holder and the revision that last placed it: no `FOR UPDATE`,
 * every writer of a place running under the page's lock its caller holds.
 */
export async function screenStampsOf(
  grant: Grant,
  pageId: string,
  tx: Executor,
): Promise<ScreenStampRow[]> {
  return tx
    .select(SCREEN_STAMPS)
    .from(screens)
    .where(scoped(screens, grant, eq(screens.pageId, pageId), shown()));
}

/** Screens of a page moved down or grown by a reflow (`../reflow.ts`), each to its new box. */
export async function reshapeScreens(
  grant: Grant,
  pageId: string,
  boxes: ReadonlyMap<string, { y: number; h: number }>,
  tx: Executor,
): Promise<void> {
  for (const [id, box] of boxes) {
    await tx
      .update(screens)
      .set({ y: box.y, h: box.h, revision: bumpRevision(screens.revision) })
      .where(scoped(screens, grant, eq(screens.id, id), eq(screens.pageId, pageId), shown()));
  }
}
