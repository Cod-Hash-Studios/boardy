import type { ErrorStatus } from "../../api";

export const AUTH_ERRORS = {
  /** An admin named by `ADMIN_EMAILS` cannot be removed or demoted from a screen. */
  ADMIN_BY_CONFIGURATION: 403,
  /** An address change needs a verified current address to confirm it. */
  EMAIL_NOT_VERIFIED: 403,
  /** A guest linking an identity another account holds must sign in to that account. */
  ACCOUNT_EXISTS: 409,
  /** The sole owner of an organization with other members must transfer it before deleting the account. */
  SOLE_OWNER_MUST_TRANSFER: 409,
} as const satisfies Record<string, ErrorStatus | null>;
