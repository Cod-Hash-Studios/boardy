import type { ScreenWarningDTO } from "@app/types/modules/screens/dto";
import type { ImageSize } from "@app/types/modules/screens/enums";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { attemptStopping } from "../../common/job-context";
import { log } from "../../common/logger";
import { anyDue } from "../../db/jobs";
import { type Grant, withTransaction } from "../../db/tenant";
import {
  drawMeasured,
  drawPng,
  evaluate,
  isTimeout,
  losslessWebp,
  type Measured,
  NotQuick,
  nothingSpent,
} from "../../integrations/headless-browser";
import { bumpPage, findBoard, lockBoard, lockPage } from "../boards";
import { announce } from "../realtime";
import type { ObjectKey } from "../storage";
import { boardFileUrl } from "./addresses";
import { PLACE_ATTRIBUTE } from "./edits";
import { failureOf, imageScale, imageStale, sharpOwed, sharpScale } from "./mappers";
import { type Served, serveScreensFile } from "./origin";
import { outsideReader } from "./outside";
import {
  claimScreenImage,
  findScreen,
  lockScreensOfPage,
  pngScreensOfBoard,
  recordDrawing,
  recordDrawingFailure,
  recordEncoding,
  recordSharp,
  releaseScreenImage,
  type ScreenRow,
  unsharpenedScreensOfBoard,
} from "./queries";
import { relayPage } from "./relay";
import { readFile, storeFile, tokenOf } from "./service/common";

/**
 * The jobs' work on a screen's own images, drawn by the headless renderer; what holds several is in
 * `./work-layouts.ts`, exports in `./work-exports.ts`. Each run reads fresh rows, so a job enqueued
 * for an older write draws the newest one, and one that finds its work done does nothing.
 */

/**
 * What one drawing loads: the origin's own files, then what its screen names on another site, read
 * for the renderer within the drawing's bounds (`./outside.ts`).
 */
export function servingDrawing() {
  const outside = outsideReader();
  return async (url: string): Promise<Served | null> =>
    (await serveScreensFile(url)) ?? outside(url);
}

/** A drawing's resolver, with pages of our own the renderer opens at `__<name>`. */
export function servingWith(pages: ReadonlyMap<string, Served>) {
  const serve = servingDrawing();
  return async (url: string): Promise<Served | null> => {
    const path = new URL(url).pathname;
    const own = [...pages.entries()].find(([name]) => path.endsWith(`/${name}`));
    return own ? own[1] : serve(url);
  };
}

export const html = (body: string): Served => ({
  status: 200,
  body: new TextEncoder().encode(body),
  headers: { "Content-Type": "text/html; charset=utf-8" },
});

/** A screen drawn at its size, its height measured by its last drawing: whole. */
export function drawScreen(token: string, row: ScreenRow, scale: number): Promise<Uint8Array> {
  return drawPng({
    url: boardFileUrl(token, row.path),
    serve: servingDrawing(),
    width: row.w,
    // A page sized by its viewport is exported as its image shows it: its device's height kept.
    ...(row.viewportSized ? { height: row.frameH, whole: row.h } : { height: row.h }),
    scale,
  });
}

/**
 * The place in its file of the element a screen shows at a share of its size, laid out as its image
 * is: the button or the link it dresses, when it is inside one. `null` where the file writes none
 * there, but the page itself.
 */
export async function placeUnder(
  grant: Grant,
  row: ScreenRow,
  at: { x: number; y: number },
): Promise<number | null> {
  const board = await findBoard(grant, row.boardId);
  if (!board) return null;
  const [x, y] = [at.x * row.w, at.y * row.h];
  const place = await evaluate<string | null>(
    {
      url: boardFileUrl(tokenOf(grant, board), row.path),
      serve: servingDrawing(),
      width: row.w,
      height: row.viewportSized ? row.frameH : row.h,
      scale: 1,
    },
    `(() => {
      // At once, whatever the scroll-behavior of the page: read on its way, another thing is there.
      scrollTo({ top: Math.max(0, ${y} - innerHeight / 2), behavior: "instant" });
      if (${y} - scrollY > innerHeight) return null;
      const shown = document.elementFromPoint(
        Math.min(${x}, innerWidth - 1),
        Math.min(${y} - scrollY, innerHeight - 1),
      );
      const marked = "[${PLACE_ATTRIBUTE}]";
      const pressed = shown?.closest('a, button, [role="button"]')?.closest(marked);
      return (pressed ?? shown?.closest(marked))?.getAttribute("${PLACE_ATTRIBUTE}") ?? null;
    })()`,
  );
  return place !== null && /^\d+$/.test(place) ? Number(place) : null;
}

/** How long a drawing job holds its screen: its attempt's timeout. */
const CLAIM_SECONDS = 120;

/** A drawing job's turns of holding its screen, and its drawings each turn; a test plants smaller ones. */
export const DRAW_BOUND = { turns: 3, passes: 5 };

/** Shown on its board: not archived, nor waiting with its zone, page, board or project. */
export const shownRow = (row: ScreenRow | null): row is ScreenRow =>
  row !== null && row.archivedAt === null && row.heldBy === null;

/** What a drawing found it cannot show whole, as data its agent's tool and the board word. */
function drawnWarnings(drawn: Measured): ScreenWarningDTO[] {
  const found: ScreenWarningDTO[] = [];
  if (drawn.past) found.push({ kind: "past_height", max: SCREEN_LIMITS.maxSize });
  else if (drawn.viewportBound) found.push({ kind: "viewport_bound" });
  if (drawn.scrollsInside) found.push({ kind: "scrolls_inside" });
  return found;
}

/**
 * A drawing recorded with the height it measured: under the page's
 * lock, as the page's batch takes it (board, page, its zones and sections written, then its screens
 * locked), so nothing re-lays the page crosswise. A height that moved re-lays what lies below and
 * what holds it, and raises the page's revision. Answers whether it was recorded: a screen
 * rewritten or resized since is drawn again by its holder.
 */
async function recordMeasured(
  grant: Grant,
  row: ScreenRow,
  drawn: Measured,
  keys: {
    small: ObjectKey;
    large: ObjectKey;
    thumb: ObjectKey;
    sharp: ObjectKey | null | "owed";
  },
): Promise<boolean> {
  return withTransaction(async (tx) => {
    const board = await lockBoard(grant, row.boardId, tx);
    if (!board) return false;
    if (!(await lockPage(grant, row.pageId, tx))) return false;
    const fresh = await findScreen(grant, row.id, tx);
    if (
      !shownRow(fresh) ||
      fresh.contentRevision !== row.contentRevision ||
      // One of its images arrived while it was drawn (`staleDrawings`).
      fresh.imageRevision !== row.imageRevision ||
      fresh.w !== row.w ||
      fresh.pageId !== row.pageId
    )
      return false;
    const moved = drawn.height !== fresh.h;
    // Its zones and sections, then the screens below it: the batch's order.
    if (moved)
      await relayPage(grant, row.pageId, { id: row.id, from: fresh.h, h: drawn.height }, tx);
    await lockScreensOfPage(grant, row.pageId, tx);
    const recorded = await recordDrawing(
      grant,
      row.id,
      {
        ...keys,
        revision: row.contentRevision,
        w: row.w,
        h: drawn.height,
        warnings: drawnWarnings(drawn),
        faults: drawn.faults,
        viewportSized: drawn.viewportSized,
        moved,
      },
      tx,
    );
    if (!recorded) return false;
    if (moved) await bumpPage(grant, row.pageId, tx);
    announce([{ grant, action: "screen.changed", targetId: row.id, boards: [board] }]);
    return true;
  });
}

/**
 * No attempt is left: the reason is kept for whoever waits for the image, void at the next write
 * (`failureOf`). `false` when the screen changed since the last attempt: it is to be tried again.
 */
export async function giveUpDrawing(grant: Grant, screenId: string): Promise<boolean> {
  const row = await findScreen(grant, screenId);
  if (!shownRow(row) || !imageStale(row)) return true;
  const { contentRevision: revision, w, imageFailure: last } = row;
  if (last && (last.revision !== revision || last.w !== w)) return false;
  await recordDrawingFailure(grant, row, {
    revision,
    w,
    reason: last?.reason ?? "error",
    settled: true,
  });
  return true;
}

/** What measures and draws a page of a screen's whole at its width. */
const wholeOf = (url: string, row: ScreenRow, size: ImageSize) => ({
  url,
  serve: servingDrawing(),
  width: row.w,
  floor: row.frameH,
  max: SCREEN_LIMITS.maxSize,
  scaleFor: (height: number) => imageScale(size, row.w, height),
});

/** A screen as an address of its board's shows it (a proposal's page), drawn and stored. */
export async function drawnAt(
  grant: Grant,
  row: ScreenRow,
  file: string,
  size: ImageSize,
): Promise<{ key: ObjectKey; width: number } | null> {
  const board = await findBoard(grant, row.boardId);
  if (!board) return null;
  const {
    images: [image],
    height,
  } = await drawMeasured(wholeOf(boardFileUrl(tokenOf(grant, board), file), row, size));
  if (!image) throw new Error("A drawing is one image");
  const { key } = await storeFile(grant, "screens.image", image, "image/webp");
  return { key, width: Math.round(row.w * imageScale(size, row.w, height)) };
}

/** One drawing of the screen as it is now; its board once a new image is recorded. */
async function drawOnce(grant: Grant, screenId: string, quick: boolean): Promise<string | null> {
  const row = await findScreen(grant, screenId);
  if (!drawingOwed(row)) return null;
  const board = await findBoard(grant, row.boardId);
  if (!board) return null;
  const spent = nothingSpent();
  // Its board by its id alone: never its name, nor its address, which opens it.
  const said = (height: number) => ({
    boardId: board.id,
    screenId,
    width: row.w,
    height,
    quick,
    ...spent,
  });
  let drawn: Awaited<ReturnType<typeof drawMeasured>>;
  try {
    drawn = await drawMeasured(
      {
        ...wholeOf(boardFileUrl(tokenOf(grant, board), row.path), row, "small"),
        // Then as read close up, its thumbnail, the small image's own shape: what a board reads of
        // it from afar, and a wide one's sharp image, which the large one already is for a page
        // sized by its viewport.
        thenAt: ({ height, viewportSized }) => {
          if (attemptStopping()) return [];
          return [
            imageScale("large", row.w, height, viewportSized),
            imageScale("thumb", row.w, height),
          ];
        },
        // The heaviest of the four, and the one a board does without: late, it is owed.
        atLast: ({ height, viewportSized }) =>
          viewportSized || attemptStopping() ? null : sharpScale(row.w, height),
      },
      { quick, spent },
    );
  } catch (error) {
    if (error instanceof NotQuick) {
      log.info("a screen leaves the quick drawings for the slow ones", said(row.h));
      throw error;
    }
    // Deleted, or its board or zone deleted, while it was drawn: nothing is left to draw.
    if (!shownRow(await findScreen(grant, screenId))) return null;
    // A page that does not answer holds the others' once, never at each attempt.
    const settled = isTimeout(error);
    await recordDrawingFailure(grant, row, {
      revision: row.contentRevision,
      w: row.w,
      reason: settled ? "timeout" : "error",
      settled,
    });
    log.warn("a screen was not drawn", { ...said(row.h), settled });
    if (settled) return null;
    throw error;
  }
  if (attemptStopping()) return null;
  const [small, large, thumb] = drawn.images;
  const sharp = drawn.last === "late" ? null : drawn.last;
  if (!small || !large || !thumb) throw new Error("A drawing is three images at least");
  const smallStored = await storeFile(grant, "screens.image", small, "image/webp");
  const largeStored = await storeFile(grant, "screens.image", large, "image/webp");
  const thumbStored = await storeFile(grant, "screens.image", thumb, "image/webp");
  const sharpStored = sharp && (await storeFile(grant, "screens.image", sharp, "image/webp"));
  await recordMeasured(grant, row, drawn, {
    small: smallStored.key,
    large: largeStored.key,
    thumb: thumbStored.key,
    sharp: drawn.last === "late" ? "owed" : (sharpStored?.key ?? null),
  });
  log.info("a screen was drawn", {
    ...said(drawn.height),
    ...(drawn.last === "late" ? { sharp: "late" } : {}),
  });
  // Recorded or not (the screen changed while drawn), its holder looks at it again.
  return row.boardId;
}

/** Shown, its image behind its content or size, and not given up on as it is now. */
const drawingOwed = (row: ScreenRow | null): row is ScreenRow =>
  shownRow(row) && imageStale(row) && failureOf(row) === null;

/** Whether a drawing of the screen is still owed. */
export async function screenStillStale(grant: Grant, screenId: string): Promise<boolean> {
  return drawingOwed(await findScreen(grant, screenId));
}

/**
 * BRD-07: a screen's image from afar, 640 and 1280 wide, its thumbnail, and a wide one's sharp
 * image, for its content and size. One job holds the screen at a time: a job meeting the hold
 * leaves it, and the holder draws again what was written while it drew, so a burst of writes costs
 * one drawing at a time. Answers its board once drawn, whose preview is then drawn again, and
 * `unfinished` when its turns ran out with the image still stale, so another job draws on; `slow`
 * when it is not quick to draw, for the slow drawings' job. A worker stopping with the image stale
 * throws, so the attempt is retried: the jobs that met the hold have left, and a job completed
 * would leave the screen drawing.
 */
export async function drawScreenImage(
  grant: Grant,
  screenId: string,
  jobId: string,
  quick: boolean,
): Promise<{ boardId: string | null; unfinished: boolean; slow: boolean }> {
  let boardId: string | null = null;
  for (let turn = 0; turn < DRAW_BOUND.turns; turn++) {
    if (!(await claimScreenImage(grant, screenId, jobId, CLAIM_SECONDS))) {
      return { boardId, unfinished: false, slow: false };
    }
    try {
      for (let pass = 0; pass < DRAW_BOUND.passes && !attemptStopping(); pass++) {
        const drawn = await drawOnce(grant, screenId, quick);
        if (!drawn) break;
        boardId = drawn;
      }
    } catch (error) {
      if (error instanceof NotQuick) return { boardId, unfinished: false, slow: true };
      throw error;
    } finally {
      await releaseScreenImage(grant, screenId, jobId);
    }
    // A write between the last look and the release met the hold and left: look once more.
    if (!(await screenStillStale(grant, screenId)))
      return { boardId, unfinished: false, slow: false };
    if (attemptStopping()) throw new Error("The worker stops: the screen is drawn again");
  }
  return { boardId, unfinished: true, slow: false };
}

/**
 * How long one run draws a page's tiles or stores images again, in milliseconds, under its job's two
 * minutes: a page of a thousand screens has some hundreds, and the next run goes on from there.
 */
export const RUN_MS = 60_000;
/** The screens a run reads at once of those whose images are still PNGs. */
const ENCODE_BATCH = 20;

/**
 * The same drawing stored again as lossless WebPs: its images read, encoded pixel for pixel, kept
 * under new files, and recorded only if the screen still shows that drawing. Its time does not
 * move, so the page's far view, cut from these very pixels, stands, and a browser that kept a
 * picture of it reads nothing again.
 */
async function encodeOnce(grant: Grant, row: ScreenRow): Promise<boolean> {
  if (!row.imageKey) return false;
  const keys = [row.imageKey, row.imageLargeKey, row.imageThumbKey];
  const held = keys.filter((key): key is ObjectKey => key !== null);
  const pngs: Uint8Array[] = [];
  for (const key of held) pngs.push(await readFile(grant, "screens.image", key));
  const webps = await losslessWebp(pngs);
  const stored = new Map<ObjectKey, ObjectKey>();
  for (const [at, key] of held.entries()) {
    const webp = webps[at];
    if (!webp) return false;
    stored.set(key, (await storeFile(grant, "screens.image", webp, "image/webp")).key);
  }
  const small = stored.get(row.imageKey);
  if (!small) return false;
  return withTransaction((tx) =>
    recordEncoding(
      grant,
      row,
      {
        small,
        large: row.imageLargeKey ? (stored.get(row.imageLargeKey) ?? null) : null,
        thumb: row.imageThumbKey ? (stored.get(row.imageThumbKey) ?? null) : null,
      },
      tx,
    ),
  );
}

/**
 * A board's images an earlier release stored as PNGs, encoded again as lossless WebPs, a run's time
 * at most: a board of a thousand screens takes some runs. Asked where a page is read with such a
 * screen (`service/content.ts`), so each board catches up as it is opened. Answers whether some are
 * still owed; a screen that cannot be encoded is said and left as it is, never asked forever.
 */
export async function encodeBoardImages(grant: Grant, boardId: string): Promise<boolean> {
  const began = Date.now();
  const left: string[] = [];
  for (;;) {
    const rows = await pngScreensOfBoard(grant, boardId, left, ENCODE_BATCH);
    if (rows.length === 0) return false;
    for (const row of rows) {
      if (attemptStopping() || Date.now() - began > RUN_MS) return true;
      try {
        await encodeOnce(grant, row);
      } catch (error) {
        log.warn("a screen's images could not be encoded again as WebPs", {
          screenId: row.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      // Encoded, drawn again meanwhile or refused: this run does not read it twice.
      left.push(row.id);
    }
  }
}

/**
 * The sharp image of the drawing a screen already shows, drawn alone. A page that is long to draw, or
 * no longer as tall as its drawing, has none until it is drawn anew: it is not asked for again.
 */
async function sharpenOnce(grant: Grant, row: ScreenRow): Promise<void> {
  const board = await findBoard(grant, row.boardId);
  if (!board) return;
  const whole = wholeOf(boardFileUrl(tokenOf(grant, board), row.path), row, "large");
  const drawn = await drawMeasured(
    { ...whole, scaleFor: (height) => sharpScale(row.w, height) ?? whole.scaleFor(height) },
    { quick: true },
  ).catch((error: unknown) => {
    if (error instanceof NotQuick || isTimeout(error)) return null;
    throw error;
  });
  const image = drawn?.height === row.h && !drawn.viewportSized ? drawn.images[0] : undefined;
  const stored = image && (await storeFile(grant, "screens.image", image, "image/webp"));
  await recordSharp(grant, row, stored?.key ?? null);
}

/**
 * The sharp images a board's screens lack, those drawn before there were any: asked and bounded as
 * `encodeBoardImages`, from when its job `began`, and behind every drawing someone waits for. Nothing
 * is announced: a board reads them with its page, the next time. Answers whether some are still owed.
 */
export async function sharpenBoardImages(
  grant: Grant,
  boardId: string,
  began: number,
): Promise<boolean> {
  const left: string[] = [];
  for (;;) {
    const rows = await unsharpenedScreensOfBoard(grant, boardId, left, ENCODE_BATCH);
    if (rows.length === 0) return false;
    for (const row of rows) {
      left.push(row.id);
      if (!sharpOwed(row)) continue;
      if (attemptStopping() || Date.now() - began > RUN_MS) return true;
      if (await anyDue(["screens.draw-image", "screens.draw-slow-image"])) return true;
      try {
        await sharpenOnce(grant, row);
      } catch (error) {
        log.warn("a screen's sharp image could not be drawn", {
          screenId: row.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}
