import type { OrganizationRole } from "../auth/enums";

export const AGENTS_PERMISSIONS = {
  /** AGT-04, AGT-06: every link of the organization seen and withdrawn, not only one's own. */
  manageAgentLinks: ["owner", "admin"],
} as const satisfies Record<string, readonly OrganizationRole[]>;
