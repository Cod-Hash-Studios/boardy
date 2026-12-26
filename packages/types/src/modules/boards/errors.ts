import type { ErrorStatus } from "../../api";

export const BOARDS_ERRORS = {
  /** A board this person may not reach answers as one that does not exist (0013). */
  BOARD_NOT_FOUND: 404,
  PAGE_NOT_FOUND: 404,
  NODE_NOT_FOUND: 404,
  /** The project holds `BOARD_LIMITS.perProject` live boards already. */
  BOARD_LIMIT_REACHED: 403,
  /** The board holds `BOARD_LIMITS.pagesPerBoard` live pages already. */
  PAGE_LIMIT_REACHED: 403,
  /** A board keeps one page at least (BRD-01). */
  PAGE_IS_LAST: 400,
  /** A published prototype cut, or never of this board (BRD-70). */
  PUBLICATION_NOT_FOUND: 404,
  /** The board has `BOARD_LIMITS.publications` published prototypes already. */
  PUBLICATION_LIMIT_REACHED: 403,
  /** A section past the fourth level, or a section dropped where what it holds would pass it (BRD-03). */
  SECTION_TOO_DEEP: 400,
  /** A node named as a parent sits on another page. */
  NODE_PARENT_ON_OTHER_PAGE: 400,
  /** A zone with a parent, a section without one or in an object, an object in anything, a node in itself. */
  NODE_PARENT_INVALID: 400,
  /** The page things are sent to would hold more than `BOARD_LIMITS.nodesPerPage` (BRD-72). */
  PAGE_FULL: 403,
  /** One of the things sent was placed by another since the sender's revision: none went (BRD-72). */
  THINGS_CHANGED: 409,
  /** An object is removed by the batch, never archived. */
  NODE_NOT_ARCHIVED: 400,
} as const satisfies Record<string, ErrorStatus | null>;
