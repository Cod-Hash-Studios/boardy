import type { OrganizationRole } from "../auth/enums";

export const AI_PERMISSIONS = {
  /** The acceptance page. */
  manageAi: ["owner", "admin"],
} as const satisfies Record<string, readonly OrganizationRole[]>;
