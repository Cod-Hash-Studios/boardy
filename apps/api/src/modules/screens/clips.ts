import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { attemptStopping } from "../../common/job-context";
import type { Grant, Tx } from "../../db/tenant";
import { isTimeout } from "../../integrations/headless-browser";
import { recordClip } from "../../integrations/headless-browser/clip";
import { findBoard } from "../boards";
import { announce } from "../realtime";
import { boardFileUrl } from "./addresses";
import { clipOwed, drawingOf, imageStale } from "./mappers";
import { clipsBeside, findScreen, recordClipOf, type ScreenRow } from "./queries";
import { storeFile, tokenOf } from "./service/common";
import { servingDrawing, shownRow } from "./work";
import { recordDrawn } from "./work-layouts";

/** The screen, while it shows the drawing `drawingId`, whose clip was not looked for. */
async function owedBy(
  grant: Grant,
  screenId: string,
  drawingId: string,
): Promise<ScreenRow | null> {
  const row = await findScreen(grant, screenId);
  return shownRow(row) && clipOwed(row) && drawingOf(row) === drawingId ? row : null;
}

/**
 * PRO-13: what goes on moving in a screen's first viewport, recorded as a silent loop beside the
 * drawing it shows, once a drawing. A screen drawn anew has asked for its own.
 */
export async function recordScreenClip(
  grant: Grant,
  screenId: string,
  drawingId: string,
): Promise<void> {
  const row = await owedBy(grant, screenId, drawingId);
  if (!row || imageStale(row)) return;
  const board = await findBoard(grant, row.boardId);
  if (!board) return;
  const full = async (tx?: Tx) =>
    (await clipsBeside(grant, row, tx)) >= SCREEN_LIMITS.clip.perBoard;
  const clip = (await full())
    ? null
    : await recordClip({
        url: boardFileUrl(tokenOf(grant, board), row.path),
        serve: servingDrawing(),
        width: row.w,
        height: row.frameH,
      }).catch((error: unknown) => {
        // A page that does not answer holds the others' once, never at each attempt.
        if (isTimeout(error)) return null;
        throw error;
      });
  if (attemptStopping()) throw new Error("The worker stops: the clip is recorded again");
  const stored = clip && {
    key: (await storeFile(grant, "screens.clip", clip, "video/webm")).key,
    bytes: clip.byteLength,
  };
  // Counted again under the board's lock: another's may have taken the last place meanwhile.
  await recordDrawn(grant, row.boardId, async (tx) => {
    const kept = stored && !(await full(tx)) ? stored : null;
    if ((await recordClipOf(grant, row, kept, tx)) && kept)
      announce([{ grant, action: "screen.changed", targetId: row.id, boards: [board] }]);
  });
}

/** No attempt is left: its drawing has no clip, and is not asked for one again. */
export async function giveUpClip(grant: Grant, screenId: string, drawingId: string): Promise<void> {
  const row = await owedBy(grant, screenId, drawingId);
  if (row) await recordClipOf(grant, row, null);
}
