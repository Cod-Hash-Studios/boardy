import type { BoardHeld } from "@app/types/modules/boards/dto";
import { asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { bumpRevision } from "../../../db/revision";
import { type Executor, type Grant, locked, scoped, scopedValues } from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import { screenFileRefs, screens } from "../schema";

/** A board's shown screens, held in their order for a version's restore. */
export async function lockScreensOfBoard(
  grant: Grant,
  boardId: string,
  /** The pages, zones and sections coming back: the screens waiting under each are taken too. */
  back: readonly string[],
  tx: Executor,
): Promise<{ id: string; pageId: string; title: string; path: string; heldBy: string | null }[]> {
  return locked(
    screens,
    tx
      .select({
        id: screens.id,
        pageId: screens.pageId,
        title: screens.title,
        path: screens.path,
        heldBy: screens.heldBy,
      })
      .from(screens)
      .where(
        scoped(
          screens,
          grant,
          eq(screens.boardId, boardId),
          isNull(screens.archivedAt),
          or(
            isNull(screens.heldBy),
            back.length > 0 ? inArray(screens.heldBy, [...back]) : undefined,
          ),
        ),
      )
      .orderBy(asc(screens.id)),
  );
}

/** Off their paths, all at once: a version then gives each back its own, two exchanged since too. */
export async function parkScreens(
  grant: Grant,
  ids: readonly string[],
  tx: Executor,
): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(screens)
    .set({ archivedAt: sql`now()` })
    .where(scoped(screens, grant, inArray(screens.id, [...ids])));
}

/** A screen as a version holds it, written back: its row made again when it was purged since. */
export async function restoreScreenRow(
  grant: Grant,
  place: VersionPlace & { boardId: string; placeChangedIn: number },
  tx: Executor,
): Promise<void> {
  const values = {
    placeChangedIn: place.placeChangedIn,
    boardId: place.boardId,
    pageId: place.pageId,
    parentNodeId: place.parentId,
    held: place.held ?? null,
    title: place.title,
    path: place.path,
    fileKey: place.fileKey,
    fileSha256: place.sha256,
    sizeBytes: place.sizeBytes,
    parts: place.parts,
    x: place.x,
    y: place.y,
    w: place.w,
    h: place.h,
    ...(place.frameH === undefined ? {} : { frameH: place.frameH }),
  };
  await tx
    .insert(screens)
    .values(scopedValues(grant, { id: place.id, ...values }))
    .onConflictDoUpdate({
      target: screens.id,
      set: {
        ...values,
        archivedAt: null,
        heldBy: null,
        writtenAt: sql`now()`,
        revision: bumpRevision(screens.revision),
        contentRevision: bumpRevision(screens.contentRevision),
      },
      setWhere: eq(screens.organizationId, grant.organizationId),
    });
}

/** A screen's place and file as a version recorded them. */
export interface VersionPlace {
  id: string;
  pageId: string;
  parentId: string | null;
  /** Absent from a version made before a screen had any. */
  held?: BoardHeld | null;
  title: string;
  path: string;
  fileKey: ObjectKey;
  sha256: string;
  sizeBytes: number;
  parts: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its device frame's height; a version written before frames had one restores the default. */
  frameH?: number;
}

/** A part's file as a version recorded it. */
export type VersionPart = Pick<VersionPlace, "path" | "fileKey" | "sha256" | "sizeBytes">;

/** A version holds the files it names, their sizes read from the rows that name them. */
export async function insertVersionRefs(
  grant: Grant,
  versionId: string,
  files: readonly { fileKey: ObjectKey; sizeBytes: number }[],
  tx: Executor,
): Promise<void> {
  if (files.length === 0) return;
  await tx
    .insert(screenFileRefs)
    .values(files.map((file) => scopedValues(grant, { ...file, versionId })));
}

export async function deleteVersionRefs(
  grant: Grant,
  versionId: string,
  tx: Executor,
): Promise<void> {
  await tx
    .delete(screenFileRefs)
    .where(scoped(screenFileRefs, grant, eq(screenFileRefs.versionId, versionId)));
}

/** Whether a version names a key (`screen_file_ref`). */
export async function versionNames(grant: Grant, fileKey: string, tx: Executor): Promise<boolean> {
  const rows = await tx
    .select({ id: screenFileRefs.id })
    .from(screenFileRefs)
    .where(scoped(screenFileRefs, grant, sql`${screenFileRefs.fileKey} = ${fileKey}`))
    .limit(1);
  return rows.length > 0;
}
