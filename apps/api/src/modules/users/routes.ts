import { moduleRoutes } from "../routing";
import { currentProfile, renameAccount } from "./service";

const { router, mount } = moduleRoutes("me");

mount("GET /api/v1/me", {
  summary: "Current user profile",
  description:
    "Profile of the signed-in user, with platform role and active organization. Its revision is the answer's ETag, which a rename sends in If-Match.",
  errors: ["USER_NOT_FOUND"],
  handler: ({ caller }) => currentProfile(caller.user.id, caller.activeOrganizationId),
});

mount("PATCH /api/v1/me", {
  summary: "Rename the signed-in user",
  description:
    "Against the revision read, sent in If-Match: a rename saved meanwhile, in another tab, is refused 412. Refused while impersonating.",
  errors: ["VALIDATION_ERROR", "FORBIDDEN", "USER_NOT_FOUND"],
  handler: ({ caller, input: { json }, revision }) =>
    renameAccount(
      {
        userId: caller.user.id,
        activeOrganizationId: caller.activeOrganizationId,
        impersonatedBy: caller.impersonatedBy,
      },
      revision,
      json.name,
    ),
});

export { router as meRoutes };
