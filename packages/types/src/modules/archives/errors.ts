import type { ErrorStatus } from "../../api";

export const ARCHIVES_ERRORS = {
  ARCHIVE_ENTRY_NOT_FOUND: 404,
  /** ARC-03: what held it waits in the archives too, restored first. */
  ARCHIVE_PARENT_ARCHIVED: 409,
} as const satisfies Record<string, ErrorStatus | null>;
