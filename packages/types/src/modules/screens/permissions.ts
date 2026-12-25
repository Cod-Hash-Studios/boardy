import type { OrganizationRole } from "../auth/enums";

export const SCREENS_PERMISSIONS = {
  /** The organization's screens and bytes against the beta's bounds: every member, no guest. */
  readBounds: ["owner", "admin", "editor", "commenter", "viewer"],
} as const satisfies Record<string, readonly OrganizationRole[]>;
