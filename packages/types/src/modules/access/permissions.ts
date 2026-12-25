import type { OrganizationRole } from "../auth/enums";

export const ACCESS_PERMISSIONS = {
  /** Sharing a project or a board the person may edit (SHR-01). A guest's `edit` share does not give it. */
  share: ["owner", "admin", "editor"],
} as const satisfies Record<string, readonly OrganizationRole[]>;
