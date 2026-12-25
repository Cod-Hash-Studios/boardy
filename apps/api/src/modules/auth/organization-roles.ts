import type { OrganizationAct } from "@app/types";
import { ORGANIZATION_ROLES, type OrganizationRole } from "@app/types/modules/auth/enums";
import type { ORGANIZATIONS_PERMISSIONS } from "@app/types/modules/organizations/permissions";
import { may } from "@app/utils/permissions";
import type { AccessControl } from "better-auth/plugins/access";
import { defaultAc, type defaultStatements } from "better-auth/plugins/organization/access";

/**
 * Better Auth's roles, built from `ORGANIZATION_PERMISSIONS`, so the plugin and the web read one table.
 * Each organizations act names the plugin statements it covers.
 */
type Statements = {
  [Resource in keyof typeof defaultStatements]?: (typeof defaultStatements)[Resource][number][];
};

const STATEMENTS_OF: Record<keyof typeof ORGANIZATIONS_PERMISSIONS, Statements> = {
  renameOrganization: { organization: ["update"] },
  deleteOrganization: { organization: ["delete"] },
  // `member: ["create"]` is `addMember`, a server-side invitation no route exposes.
  inviteMember: { invitation: ["create"], member: ["create"] },
  cancelInvitation: { invitation: ["cancel"] },
  changeRole: { member: ["update"] },
  removeMember: { member: ["delete"] },
  // Better Auth's own rule for its `creatorRole`, set to `OWNER_ROLE`.
  manageOwners: {},
};

function statementsOf(role: OrganizationRole): Statements {
  const statements: Record<string, string[]> = {};
  for (const [act, granted] of Object.entries(STATEMENTS_OF) as [OrganizationAct, Statements][]) {
    if (!may(act, role)) continue;
    for (const [resource, actions] of Object.entries(granted)) {
      statements[resource] = [...new Set([...(statements[resource] ?? []), ...actions])];
    }
  }
  return statements as Statements;
}

/** `ac` is widened because TypeScript does not see the default's generic `newRole` as assignable to the option's. */
export const organizationAccess = {
  ac: defaultAc as AccessControl,
  roles: Object.fromEntries(
    ORGANIZATION_ROLES.map((role) => [role, defaultAc.newRole(statementsOf(role))]),
  ) as Record<OrganizationRole, ReturnType<typeof defaultAc.newRole>>,
};
