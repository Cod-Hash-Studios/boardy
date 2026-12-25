import type { OrganizationRole } from "../auth/enums";

export const AUDIT_PERMISSIONS = {
  /** Restricted, since who removed whom says as much about the people as about the organization. */
  readAuditLog: ["owner", "admin"],
} as const satisfies Record<string, readonly OrganizationRole[]>;
