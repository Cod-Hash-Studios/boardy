import type { StaleShare } from "../../hooks/stale-share";
import { boardCards, boardHeld } from "../boards/stale";
import { screenKeys } from "./keys";

/**
 * A screen written, changed or drawn (`screen.changed`) leaves its board's pages and cards stale
 * (BRD-07). Never the organization's bounds: an agent writes hundreds of screens, and each would have
 * every open tab count them all again; they are read as a tab is come back to (`useBounds()`).
 */
export const screensStale = {
  screen: (organizationId, board) => [
    ...boardHeld(organizationId, board),
    screenKeys.scope(organizationId, board?.id),
  ],
  part: (organizationId, board) => [
    ...boardHeld(organizationId, board),
    screenKeys.scope(organizationId, board?.id),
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
  file: () => [],
  export: (organizationId) => [screenKeys.exports(organizationId)],
  // The cards' picture alone: nothing of the board someone has open.
  preview: boardCards,
} satisfies StaleShare;
