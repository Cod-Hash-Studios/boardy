import type { ErrorStatus } from "../../api";

export const STORAGE_ERRORS = {
  /** Not this organization's, expired, or never sent. */
  UPLOAD_NOT_FOUND: 404,
} as const satisfies Record<string, ErrorStatus | null>;
