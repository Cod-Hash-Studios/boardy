import { answers, inOrganization, type Routes } from "../../route-entries";
import { organizationSchema } from "./dto";
import { organizationLogoSchema, renameOrganizationSchema } from "./inputs";

/** The organization's own row only. Better Auth serves members and invitations. */
export const ORGANIZATIONS_ROUTES = {
  "GET /api/v1/organization": inOrganization(answers(organizationSchema), {
    contract: { etag: true },
  }),
  "PATCH /api/v1/organization": inOrganization(answers(organizationSchema), {
    input: { json: renameOrganizationSchema },
    act: "renameOrganization",
    contract: { ifMatch: true },
  }),
  // The organization's logo, set and taken away by who may rename it.
  "PUT /api/v1/organization/logo": inOrganization(answers(organizationSchema), {
    input: { json: organizationLogoSchema },
    act: "renameOrganization",
    contract: { ifMatch: true },
  }),
  "DELETE /api/v1/organization/logo": inOrganization(answers(organizationSchema), {
    act: "renameOrganization",
    contract: { ifMatch: true },
  }),
} as const satisfies Routes;
