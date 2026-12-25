import { type Grant, withTransaction } from "../../db/tenant";
import { findBoard } from "../boards";
import { announce } from "../realtime";
import { elementUnder } from "../screens";
import { findThread, setElement } from "./queries";

/**
 * CMT-13: the element a thread was pinned on, found once by laying its screen out, then named in
 * the screen's file, so the remark follows it through a rewrite. A screen written since the pin
 * was put shows something else under it: nothing is guessed, and the pin stays where it is.
 */
export async function attachThread(grant: Grant, id: string): Promise<void> {
  const thread = await findThread(grant, id);
  if (!thread || thread.elementSoughtAt) return;
  const found = await elementUnder(grant, {
    screenId: thread.screenId,
    x: thread.x,
    y: thread.y,
    since: thread.createdAt,
  });
  await withTransaction(async (tx) => {
    if (found && !(await found.keep(tx)))
      throw new Error("The screen changed as its element was named: looked for again");
    await setElement(grant, id, found?.element ?? null, tx);
    const board = found && (await findBoard(grant, thread.boardId, tx));
    if (board) announce([{ grant, action: "thread.created", targetId: id, boards: [board] }]);
  });
}
