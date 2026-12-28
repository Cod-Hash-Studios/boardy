import type { ErrorStatus } from "../../api";

export const START_ERRORS = {
  /** No start of this person's goes on: none was made, it ended, or its board is gone. */
  START_NOT_FOUND: 404,
  /** What waits for this person opens instead: the start is for who was invited nowhere (STA-01). */
  START_INVITED: 409,
} as const satisfies Record<string, ErrorStatus | null>;
