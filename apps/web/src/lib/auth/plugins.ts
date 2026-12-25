import { ORGANIZATION_ROLES, type OrganizationRole } from "@app/types/modules/auth/enums";
import {
  adminClient,
  emailOTPClient,
  inferAdditionalFields,
  organizationClient,
} from "better-auth/client/plugins";
import type { AccessControl } from "better-auth/plugins/access";
import { defaultAc } from "better-auth/plugins/organization/access";

/**
 * The client checks no permission itself (the API does, `organization-roles.ts`): these roles only
 * type the role a call sends.
 */
const ORGANIZATION_ROLE_TYPES = Object.fromEntries(
  ORGANIZATION_ROLES.map((role) => [role, defaultAc.newRole({})]),
) as Record<OrganizationRole, ReturnType<typeof defaultAc.newRole>>;

/**
 * The Better Auth plugins of both the browser's client and the server's, so a payload change reaches
 * both sides at once. `inferAdditionalFields` mirrors the user's `additionalFields` in
 * `apps/api/src/modules/auth/config.ts`.
 */
export const AUTH_PLUGINS = [
  emailOTPClient(),
  // `ac` widened as on the server (`organization-roles.ts`).
  organizationClient({ ac: defaultAc as AccessControl, roles: ORGANIZATION_ROLE_TYPES }),
  adminClient(),
  inferAdditionalFields({ user: { locale: { type: "string", required: false } } }),
];
