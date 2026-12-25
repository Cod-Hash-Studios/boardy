import { ACCESS_PERMISSIONS } from "./modules/access/permissions";
import { AGENTS_PERMISSIONS } from "./modules/agents/permissions";
import { AI_PERMISSIONS } from "./modules/ai/permissions";
import { ARCHIVES_PERMISSIONS } from "./modules/archives/permissions";
import { AUDIT_PERMISSIONS } from "./modules/audit/permissions";
import type { OrganizationRole } from "./modules/auth/enums";
import { ORGANIZATIONS_PERMISSIONS } from "./modules/organizations/permissions";
import { PROJECTS_PERMISSIONS } from "./modules/projects/permissions";
import { SCREENS_PERMISSIONS } from "./modules/screens/permissions";
import { registry } from "./registry";

/**
 * The one table of which roles may perform each act. Better Auth, the API's guards and the web's
 * `may()` all read it, so no role is compared by name anywhere else.
 */
export const ORGANIZATION_PERMISSIONS = registry("ORGANIZATION_PERMISSIONS", {
  organizations: ORGANIZATIONS_PERMISSIONS,
  audit: AUDIT_PERMISSIONS,
  ai: AI_PERMISSIONS,
  access: ACCESS_PERMISSIONS,
  archives: ARCHIVES_PERMISSIONS,
  projects: PROJECTS_PERMISSIONS,
  screens: SCREENS_PERMISSIONS,
  agents: AGENTS_PERMISSIONS,
}) satisfies Record<string, readonly OrganizationRole[]>;

export type OrganizationAct = keyof typeof ORGANIZATION_PERMISSIONS;
