import type { Executor, Grant } from "../../../db/tenant";
import { imageKeysOf } from "../../boards";
import { lockBoardFile, markBoardFiles, markBoardFileUsed } from "../queries";

/**
 * A board's images and the bounds: an image counts while the store keeps
 * it, named by a live page or not; one no object names leaves the store a day later.
 */

/** Which of the board's files an object of a live page names, settled after a batch or a page's archive. */
export async function settleBoardFiles(grant: Grant, boardId: string, tx: Executor): Promise<void> {
  await markBoardFiles(grant, boardId, await imageKeysOf(grant, boardId, "live", tx), tx);
}

/**
 * A key an image object is about to name, under the board's lock. Its file counted from the moment it
 * was sent and counts while the store keeps it (`boundsOf`), so naming it again adds nothing to judge:
 * the bound was judged as it was sent. `"bounds"` stays in the answer's type, which the batch's skipped
 * reasons share.
 */
export async function claimImage(
  grant: Grant,
  boardId: string,
  fileKey: string,
  tx: Executor,
): Promise<"ok" | "bounds" | "gone"> {
  const file = await lockBoardFile(grant, boardId, fileKey, tx);
  if (!file) return "gone";
  await markBoardFileUsed(grant, file.id, tx);
  return "ok";
}
