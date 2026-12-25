import type { StaleShare } from "../../hooks/stale-share";
import { boardCards, boardHeld } from "../boards/stale";
import { screenKeys } from "./keys";

/** A screen written, changed or drawn (`screen.changed`) leaves its board's pages and cards stale (BRD-07). */
export const screensStale = {
  screen: (organizationId, board) => [
    ...boardHeld(organizationId, board),
    screenKeys.scope(organizationId, board?.id),
    screenKeys.bounds(organizationId),
  ],
  part: (organizationId, board) => [
    ...boardHeld(organizationId, board),
    screenKeys.scope(organizationId, board?.id),
    screenKeys.bounds(organizationId),
  ],
  variables: (organizationId, board) => [
    ...boardHeld(organizationId, board),
    board
      ? screenKeys.variables(organizationId, board.projectId)
      : screenKeys.sheets(organizationId),
  ],
  asset: (organizationId, board) => [
    ...boardHeld(organizationId, board),
    screenKeys.outline(organizationId, board?.id),
  ],
  // An image sent shows nothing until the page's batch places it, which says so itself.
  file: (organizationId) => [screenKeys.bounds(organizationId)],
  export: (organizationId) => [screenKeys.exports(organizationId)],
  // The cards' picture alone: nothing of the board someone has open.
  preview: boardCards,
} satisfies StaleShare;
