import type { ErrorStatus } from "../../api";

export const SCREENS_ERRORS = {
  /** A screen this person may not reach answers as one that does not exist (0013). */
  SCREEN_NOT_FOUND: 404,
  PART_NOT_FOUND: 404,
  SECTION_NOT_FOUND: 404,
  /** No preview is drawn yet: the board's card shows its placeholder (PRJ-08). */
  PREVIEW_NOT_FOUND: 404,
  /** Not this person's export, or deleted after its 24 hours. */
  EXPORT_NOT_FOUND: 404,
  /** The organization holds 5,000 live screens or 5 GB of files already; the detail says both, and whom to call. */
  ORGANIZATION_BOUNDS_REACHED: 403,
  /** A screen past 2 MB, a part past 512 KB, a variables sheet past 256 KB, a file past 10 MB. */
  FILE_TOO_LARGE: 413,
  /** A file whose bytes are none of the types its route takes, or unlike the type it declares. */
  FILE_TYPE_REFUSED: 415,
  /** A PDF of more screens than one export takes. */
  EXPORT_TOO_LARGE: 413,
  /** The person waits on as many exports as one may already. */
  EXPORT_LIMIT_REACHED: 403,
  /** A screen restored onto a path a live screen of its board took since. */
  SCREEN_PATH_TAKEN: 409,
  /** The zone or section named to hold a screen is not a live one of its page. */
  SCREEN_PARENT_INVALID: 400,
} as const satisfies Record<string, ErrorStatus | null>;
