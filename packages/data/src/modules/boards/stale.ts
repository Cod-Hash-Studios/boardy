import type { StaleKeys, StaleShare } from "../../hooks/stale-share";
import { projectKeys } from "../projects/keys";
import { boardKeys } from "./keys";

/** Every list a board's card is in: its project's, and the last changed whatever their project. */
export const boardCards: StaleKeys = (organizationId, board) =>
  board
    ? [boardKeys.list(organizationId, board.projectId), boardKeys.recent(organizationId)]
    : [boardKeys.lists(organizationId)];

/** What a board holds, as whoever has it open reads it, and its card. */
export const boardHeld: StaleKeys = (organizationId, board) => [
  boardKeys.scope(organizationId, board?.id),
  ...boardCards(organizationId, board),
];

export const boardsStale = {
  // A board made, renamed or archived changes its project's figures too, and what a search finds.
  board: (organizationId, board) => [
    ...boardHeld(organizationId, board),
    boardKeys.finds(organizationId),
    projectKeys.scope(organizationId),
  ],
  page: boardHeld,
  node: boardHeld,
} satisfies StaleShare;
