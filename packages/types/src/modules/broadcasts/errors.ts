import type { ErrorStatus } from "../../api";

export const BROADCASTS_ERRORS = {
  BROADCAST_NOT_FOUND: 404,
  /** Sending, sent or cancelled, so the write can no longer change it. */
  BROADCAST_LOCKED: 409,
  /** A large send without the audience count the admin confirmed. */
  BROADCAST_UNCONFIRMED: 409,
} as const satisfies Record<string, ErrorStatus | null>;
