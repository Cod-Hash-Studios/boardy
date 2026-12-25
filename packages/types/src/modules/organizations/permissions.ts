import type { OrganizationRole } from "../auth/enums";

export const ORGANIZATIONS_PERMISSIONS = {
  renameOrganization: ["owner", "admin"],
  deleteOrganization: ["owner"],
  inviteMember: ["owner", "admin"],
  cancelInvitation: ["owner", "admin"],
  changeRole: ["owner", "admin"],
  removeMember: ["owner", "admin"],
  /** Better Auth's own rule for owners, which no configuration changes. */
  manageOwners: ["owner"],
} as const satisfies Record<string, readonly OrganizationRole[]>;
