import type { ErrorStatus } from "../../api";

export const ACCESS_ERRORS = {
  /** A project or a board this person may not reach answers as one that does not exist (0013). */
  TARGET_NOT_FOUND: 404,
  SHARE_NOT_FOUND: 404,
  /** AUTH-09: an invitation gone, answered, expired or never made. */
  LINK_NOT_FOUND: 404,
  /** A share never gives more than its giver holds (SHR-05). */
  SHARE_WIDER_THAN_YOURS: 403,
  /** The onboarding is done once: its write answers this to a second one. */
  ONBOARDING_DONE: 409,
  /** The maker's form names a first organization (ONB-01). */
  ORGANIZATION_NAME_REQUIRED: 400,
} as const satisfies Record<string, ErrorStatus | null>;
