import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { AppError } from "../../common/errors";
import type { Executor, Grant } from "../../db/tenant";
import {
  type BoardRow,
  countLiveBoards,
  insertBoard,
  insertNodes,
  insertPage,
  type NodeValues,
} from "./queries";

/** A board's own rows as a copy writes them, under ids its maker drew. */
export interface BoardCopy {
  projectId: string;
  name: string;
  background: string | null;
  pages: readonly { id: string; name: string; position: number }[];
  nodes: readonly NodeValues[];
}

/**
 * BRD-47: a board made whole from rows given: the board in its project, its pages in their order,
 * and what each page shows, its zones, its sections and its objects, under the ids `screens` drew
 * for them, since an arrow names what it joins and a screen the section that holds it. A project
 * holds as many boards as a creation lets it. The screens, their files and the audit entry are
 * `screens`' (`copyBoard`), in the same transaction.
 */
export async function insertBoardCopy(
  grant: Grant,
  copy: BoardCopy,
  tx: Executor,
): Promise<BoardRow> {
  // A bound, not a quota, as a creation's: two at once on the last place may both pass it.
  if ((await countLiveBoards(grant, copy.projectId, tx)) >= BOARD_LIMITS.perProject)
    throw new AppError("The project holds as many boards as it may", "BOARD_LIMIT_REACHED");
  const board = await insertBoard(
    grant,
    { projectId: copy.projectId, name: copy.name, background: copy.background },
    tx,
  );
  for (const page of copy.pages)
    await insertPage(
      grant,
      { id: page.id, boardId: board.id, name: page.name, position: page.position },
      tx,
    );
  await insertNodes(grant, copy.nodes, tx);
  return board;
}
