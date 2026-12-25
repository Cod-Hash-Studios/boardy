import type { ErrorStatus } from "../../api";

export const USERS_ERRORS = {
  USER_NOT_FOUND: 404,
} as const satisfies Record<string, ErrorStatus | null>;
