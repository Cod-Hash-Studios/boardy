import type { ErrorStatus } from "../../api";

export const VERSIONS_ERRORS = {
  /** A version of a board the caller cannot reach, or one expired, answers as none (0013). */
  VERSION_NOT_FOUND: 404,
} as const satisfies Record<string, ErrorStatus | null>;
