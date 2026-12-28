import type { ScreenFaultDTO, ScreenWarningDTO } from "@app/types/modules/screens/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { asc, count, eq, gt, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import { hasPassed } from "../../../db/age";
import { oneOrNull } from "../../../db/returning";
import { bumpRevision } from "../../../db/revision";
import {
  type Executor,
  executor,
  type Grant,
  locked,
  scoped,
  tenantFrom,
} from "../../../db/tenant";
import type { ObjectKey } from "../../storage";
import { type DrawingFailure, screens } from "../schema";
import { imageIsStale, SCREEN_COLUMNS, type ScreenRow, settledAt, shown } from "./shared";

/** What a screen's last drawing recorded: its images, its clip and what it found. */
export type ScreenDrawing = Pick<
  typeof screens.$inferSelect,
  | "imageKey"
  | "imageLargeKey"
  | "imageThumbKey"
  | "imageSharpKey"
  | "imageSharpAt"
  | "imageDrawnAt"
  | "imageWebpAt"
  | "clipKey"
  | "clipBytes"
  | "clipAt"
  | "contentRevision"
  | "imageRevision"
  | "imageW"
  | "imageH"
  | "drawnWarnings"
  | "drawnFaults"
  | "viewportSized"
>;

/**
 * Screens whose sheet or image changed: a frame and an image are owed again. Answers those no
 * drawing waits for yet: one already behind its content has its job queued, or a holder that looks
 * again, and both read the newest. One given up on has none.
 */
export async function touchLoading(
  grant: Grant,
  ids: readonly string[],
  tx: Executor,
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .update(screens)
    .set({
      revision: bumpRevision(screens.revision),
      contentRevision: bumpRevision(screens.contentRevision),
    })
    .where(scoped(screens, grant, inArray(screens.id, [...ids])))
    .returning(SCREEN_COLUMNS);
  return rows
    .filter((row) => settledAt(row, row.contentRevision - 1))
    .map((row) => row.id)
    .sort();
}

/**
 * Screens one of whose images arrived: their drawing is owed again, their content is as it was, so no
 * open board reads their document again. `image_revision` goes below zero, one lower each time: never
 * a content's revision, and never the one a drawing under way began from, which is then done again
 * (`recordMeasured`). A failure before it is void. Answers those no drawing waits for yet, as
 * `touchLoading` does.
 */
export async function staleDrawings(
  grant: Grant,
  ids: readonly string[],
  tx: Executor,
): Promise<string[]> {
  if (ids.length === 0) return [];
  const which = scoped(screens, grant, inArray(screens.id, [...ids]));
  const before = await locked(
    screens,
    tx.select(SCREEN_COLUMNS).from(screens).where(which).orderBy(asc(screens.id)),
  );
  await tx
    .update(screens)
    .set({
      imageRevision: sql`least(coalesce(${screens.imageRevision}, 0), 0) - 1`,
      imageFailure: null,
    })
    .where(which);
  return before.filter((row) => settledAt(row, row.contentRevision)).map((row) => row.id);
}

/**
 * A drawing that failed, kept while the screen still holds the content, the width and the images it
 * began from: one an image came during is owed again (`staleDrawings`).
 */
export async function recordDrawingFailure(
  grant: Grant,
  { id, imageRevision }: Pick<ScreenRow, "id" | "imageRevision">,
  failure: DrawingFailure,
): Promise<void> {
  await executor()
    .update(screens)
    .set({ imageFailure: failure })
    .where(
      scoped(
        screens,
        grant,
        eq(screens.id, id),
        eq(screens.contentRevision, failure.revision),
        eq(screens.w, failure.w),
        sql`${screens.imageRevision} is not distinct from ${imageRevision}`,
      ),
    );
}

/**
 * Holds the screen for one drawing job until `seconds` pass: answers whether this job holds it, it
 * held it already (a retry), or the last hold lapsed.
 */
export async function claimScreenImage(
  grant: Grant,
  id: string,
  jobId: string,
  seconds: number,
): Promise<boolean> {
  const rows = await executor()
    .update(screens)
    .set({
      imageClaimedBy: jobId,
      imageClaimedUntil: sql`now() + make_interval(secs => ${seconds})`,
    })
    .where(
      scoped(
        screens,
        grant,
        eq(screens.id, id),
        or(
          isNull(screens.imageClaimedBy),
          eq(screens.imageClaimedBy, jobId),
          hasPassed(screens.imageClaimedUntil),
        ),
      ),
    )
    .returning({ id: screens.id });
  return rows.length > 0;
}

export async function releaseScreenImage(grant: Grant, id: string, jobId: string): Promise<void> {
  await executor()
    .update(screens)
    .set({ imageClaimedBy: null, imageClaimedUntil: null })
    .where(scoped(screens, grant, eq(screens.id, id), eq(screens.imageClaimedBy, jobId)));
}

/**
 * A drawing recorded, while the screen still holds the content and the width drawn: its images, its
 * measured height and what the drawing found. Answers whether it was recorded; its `revision` moves
 * only when its height did, which its page shows.
 */
export async function recordDrawing(
  grant: Grant,
  id: string,
  drawing: {
    small: ObjectKey;
    large: ObjectKey;
    thumb: ObjectKey;
    /** `owed` when its page did not answer in time for it: asked again later (`unsharpenedScreensOfBoard`). */
    sharp: ObjectKey | null | "owed";
    revision: number;
    w: number;
    h: number;
    warnings: ScreenWarningDTO[];
    faults: ScreenFaultDTO[];
    viewportSized: boolean;
    moved: boolean;
  },
  tx: Executor,
): Promise<boolean> {
  const rows = await tx
    .update(screens)
    .set({
      imageKey: drawing.small,
      imageLargeKey: drawing.large,
      imageThumbKey: drawing.thumb,
      imageSharpKey: drawing.sharp === "owed" ? null : drawing.sharp,
      imageRevision: drawing.revision,
      imageW: drawing.w,
      imageH: drawing.h,
      // One statement, one `now()`: the drawing recorded is the one stored as WebPs.
      imageDrawnAt: sql`now()`,
      imageWebpAt: sql`now()`,
      imageSharpAt: drawing.sharp === "owed" ? null : sql`now()`,
      h: drawing.h,
      drawnWarnings: drawing.warnings,
      drawnFaults: drawing.faults,
      viewportSized: drawing.viewportSized,
      ...(drawing.moved ? { revision: bumpRevision(screens.revision) } : {}),
    })
    .where(
      scoped(
        screens,
        grant,
        eq(screens.id, id),
        eq(screens.contentRevision, drawing.revision),
        eq(screens.w, drawing.w),
      ),
    )
    .returning({ id: screens.id });
  return rows.length > 0;
}

/**
 * A board's screens whose images are still PNGs (`screens.imageWebpAt`), a few at a time, but those
 * named: the ones a run could not encode, left for a later one.
 */
export async function pngScreensOfBoard(
  grant: Grant,
  boardId: string,
  but: readonly string[],
  limit: number,
): Promise<ScreenRow[]> {
  return executor()
    .select(SCREEN_COLUMNS)
    .from(screens)
    .where(
      scoped(
        screens,
        grant,
        eq(screens.boardId, boardId),
        isNotNull(screens.imageKey),
        isNotNull(screens.imageDrawnAt),
        sql`${screens.imageWebpAt} is distinct from ${screens.imageDrawnAt}`,
        but.length > 0 ? notInArray(screens.id, [...but]) : undefined,
      ),
    )
    .orderBy(screens.id)
    .limit(limit);
}

/**
 * A drawing's images stored again, the same pixels as WebPs: recorded only while the screen still
 * shows that drawing, known by its image's file, which every drawing stores anew; one drawn again
 * meanwhile keeps its new images.
 */
export async function recordEncoding(
  grant: Grant,
  row: Pick<ScreenRow, "id" | "imageKey">,
  keys: { small: ObjectKey; large: ObjectKey | null; thumb: ObjectKey | null },
  tx: Executor,
): Promise<boolean> {
  if (!row.imageKey) return false;
  const rows = await tx
    .update(screens)
    .set({
      imageKey: keys.small,
      imageLargeKey: keys.large,
      imageThumbKey: keys.thumb,
      imageWebpAt: screens.imageDrawnAt,
    })
    .where(scoped(screens, grant, eq(screens.id, row.id), eq(screens.imageKey, row.imageKey)))
    .returning({ id: screens.id });
  return rows.length > 0;
}

/**
 * A board's shown screens wide enough to want a sharp image and whose drawing was never asked for one
 * (`sharpOwed`, which judges the rest), a few at a time, but those named.
 */
export async function unsharpenedScreensOfBoard(
  grant: Grant,
  boardId: string,
  but: readonly string[],
  limit: number,
): Promise<ScreenRow[]> {
  return executor()
    .select(SCREEN_COLUMNS)
    .from(screens)
    .where(
      scoped(
        screens,
        grant,
        eq(screens.boardId, boardId),
        shown(),
        isNotNull(screens.imageKey),
        sql`${screens.imageSharpAt} is distinct from ${screens.imageDrawnAt}`,
        gt(screens.w, SCREEN_LIMITS.largeWidth / 2),
        but.length > 0 ? notInArray(screens.id, [...but]) : undefined,
      ),
    )
    .orderBy(screens.id)
    .limit(limit);
}

/**
 * The sharp image of the drawing a screen shows, `null` where none is to be had: recorded only while
 * it still shows that drawing, of that content. Nothing else of the row moves.
 */
export async function recordSharp(
  grant: Grant,
  row: ScreenRow,
  key: ObjectKey | null,
): Promise<void> {
  if (!row.imageKey || row.imageRevision === null) return;
  await executor()
    .update(screens)
    .set({ imageSharpKey: key, imageSharpAt: screens.imageDrawnAt })
    .where(
      scoped(
        screens,
        grant,
        eq(screens.id, row.id),
        eq(screens.imageKey, row.imageKey),
        eq(screens.contentRevision, row.contentRevision),
        eq(screens.imageRevision, row.imageRevision),
        eq(screens.w, row.w),
      ),
    );
}

/** A screen's image found from a signed address: shown on that board, in a live organization. */
export async function screenImageOfAddress(
  organizationId: string,
  boardId: string,
  screenId: string,
): Promise<{
  imageKey: ObjectKey | null;
  imageLargeKey: ObjectKey | null;
  imageThumbKey: ObjectKey | null;
  imageSharpKey: ObjectKey | null;
  clipKey: ObjectKey | null;
  clipBytes: number | null;
  clipAt: Date | null;
  imageDrawnAt: Date | null;
} | null> {
  return oneOrNull(
    executor()
      .select({
        imageKey: screens.imageKey,
        imageLargeKey: screens.imageLargeKey,
        imageThumbKey: screens.imageThumbKey,
        imageSharpKey: screens.imageSharpKey,
        clipKey: screens.clipKey,
        clipBytes: screens.clipBytes,
        clipAt: screens.clipAt,
        imageDrawnAt: screens.imageDrawnAt,
      })
      .from(screens)
      .where(
        tenantFrom(
          "screens-address",
          screens,
          eq(screens.organizationId, organizationId),
          eq(screens.boardId, boardId),
          eq(screens.id, screenId),
          shown(),
        ),
      )
      .limit(1),
  );
}

/**
 * The board's shown screens whose image is still owed, `except` those about to be drawn: the
 * drawing's priority, so a board's burst waits behind a lone write elsewhere.
 */
export async function drawingsOwed(
  grant: Grant,
  boardId: string,
  except: readonly string[],
  tx: Executor = executor(),
): Promise<number> {
  const [row] = await tx
    .select({ owed: count() })
    .from(screens)
    .where(
      scoped(
        screens,
        grant,
        eq(screens.boardId, boardId),
        isNull(screens.archivedAt),
        except.length > 0 ? notInArray(screens.id, [...except]) : undefined,
        imageIsStale(),
      ),
    );
  return row?.owed ?? 0;
}
