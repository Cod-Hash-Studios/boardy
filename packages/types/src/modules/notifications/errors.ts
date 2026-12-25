import type { ErrorStatus } from "../../api";

export const NOTIFICATIONS_ERRORS = {
  /** Also answered for another person's notification. */
  NOTIFICATION_NOT_FOUND: 404,
} as const satisfies Record<string, ErrorStatus | null>;
