import { moduleRoutes } from "../routing";
import { organizationSettings, renameOrganization, setOrganizationLogo } from "./service";

// Members and invitations stay with Better Auth (`/api/auth/organization/*`).
const { router, mount } = moduleRoutes("organizations");

mount("GET /api/v1/organization", {
  summary: "Read the active organization",
  description:
    "Its name and slug, for any member. Its revision is the answer's ETag, which a rename sends in If-Match.",
  errors: ["NOT_FOUND"],
  handler: ({ caller }) => organizationSettings(caller.grant),
});

mount("PATCH /api/v1/organization", {
  summary: "Rename the active organization",
  description:
    "Against the revision read, sent in If-Match: a rename another member saved meanwhile is refused 412. Owners and admins only.",
  errors: ["VALIDATION_ERROR", "NOT_FOUND"],
  handler: ({ caller, input: { json }, revision }) =>
    renameOrganization(caller.grant, caller.actor, revision, json.name),
});

mount("PUT /api/v1/organization/logo", {
  summary: "Set the active organization's logo",
  description:
    "A PNG, a JPEG or a WebP in base64, at most 40 kB and 512 pixels a side, its type read from its bytes. Against the revision read, sent in If-Match. Owners and admins only.",
  errors: ["VALIDATION_ERROR", "NOT_FOUND", "FILE_TOO_LARGE", "FILE_TYPE_REFUSED"],
  handler: ({ caller, input: { json }, revision }) =>
    setOrganizationLogo(caller.grant, caller.actor, revision, json),
});

mount("DELETE /api/v1/organization/logo", {
  summary: "Take the active organization's logo away",
  description:
    "Its initials stand for it again. Against the revision read, sent in If-Match. Owners and admins only.",
  errors: ["NOT_FOUND"],
  handler: ({ caller, revision }) =>
    setOrganizationLogo(caller.grant, caller.actor, revision, null),
});

export { router as organizationRoutes };
