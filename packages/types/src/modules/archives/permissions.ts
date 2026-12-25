import type { OrganizationRole } from "../auth/enums";

export const ARCHIVES_PERMISSIONS = {
  /** ARC-05: a viewer, a commenter or a guest has no archives page. */
  readArchives: ["owner", "admin", "editor"],
  restoreArchived: ["owner", "admin", "editor"],
  /** ARC-04: a person who is `owner` or `admin`, never an agent. */
  purgeArchived: ["owner", "admin"],
} as const satisfies Record<string, readonly OrganizationRole[]>;
