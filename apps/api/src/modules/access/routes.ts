import { pathOf } from "@app/types";
import { moduleRoutes } from "../routing";
import {
  askToEdit,
  createShare,
  finishOnboarding,
  landingOf,
  lapsedInvitation,
  linkAddress,
  listShares,
  placeOf,
  readOnboarding,
  updateShare,
  withdrawShare,
} from "./service";

/** HTTP only: each operation calls one use case in `./service.ts`. */
const { router, mount } = moduleRoutes("access");

mount("GET /api/v1/projects/{id}/shares", {
  summary: "Who has access to a project",
  description:
    "The members by count, never a guest among them, and each share on the project. A project the caller may not reach answers 404.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "TARGET_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => listShares(caller, { kind: "project", id: param.id }),
});

mount("GET /api/v1/boards/{id}/shares", {
  summary: "Who has access to a board",
  description: "As the project's, for one board: its own shares, not its project's.",
  errors: ["VALIDATION_ERROR", "NO_ACTIVE_ORGANIZATION", "TARGET_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => listShares(caller, { kind: "board", id: param.id }),
});

mount("POST /api/v1/shares", {
  summary: "Share a project or a board with an address",
  description:
    "An address that is no member is invited as a guest, the share opening once the invitation is accepted; a second share to it follows the same invitation. A member is told by email. A second share of one target to one person changes its access.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "TARGET_NOT_FOUND",
    "RATE_LIMITED",
  ],
  handler: async ({ caller, input: { json } }) => {
    const data = await createShare(caller, json);
    return { data, location: pathOf("/api/v1/shares/{id}", { id: data.id }) };
  },
});

mount("PATCH /api/v1/shares/{id}", {
  summary: "Change a share's access",
  description: "Never wider than the caller's own access, against the revision read.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "SHARE_NOT_FOUND",
    "TARGET_NOT_FOUND",
    "SHARE_WIDER_THAN_YOURS",
  ],
  handler: ({ caller, input: { param, json }, revision }) =>
    updateShare(caller, param.id, revision, json),
});

mount("DELETE /api/v1/shares/{id}", {
  summary: "Withdraw a share",
  description:
    "By an owner, an admin or an editor who may edit its target, or by the person it was given to. A guest's last share in the organization ends their place in it.",
  errors: [
    "VALIDATION_ERROR",
    "NO_ACTIVE_ORGANIZATION",
    "FORBIDDEN",
    "SHARE_NOT_FOUND",
    "TARGET_NOT_FOUND",
  ],
  handler: ({ caller, input: { param } }) => withdrawShare(caller, param.id),
});

mount("GET /api/v1/projects/{id}/organization", {
  summary: "The organization a project is in",
  description:
    "For a link, which names a project alone: whichever organization the session holds, the client then names this one on every request. A project the caller may not open answers 404, as one that does not exist.",
  errors: ["VALIDATION_ERROR", "TARGET_NOT_FOUND"],
  handler: ({ caller, input: { param } }) =>
    placeOf(caller.user, { kind: "project", id: param.id }),
});

mount("GET /api/v1/boards/{id}/organization", {
  summary: "The organization a board is in",
  description: "As the project's, for a board.",
  errors: ["VALIDATION_ERROR", "TARGET_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => placeOf(caller.user, { kind: "board", id: param.id }),
});

mount("GET /api/v1/landing", {
  summary: "Where the signed-in person lands",
  description:
    "The onboarding until it is done; then the organization used last where they are more than a guest; else the last project or board shared with them; else nothing open.",
  errors: ["USER_NOT_FOUND"],
  handler: ({ caller }) => landingOf(caller.user.id, caller.activeOrganizationId),
});

mount("GET /api/v1/public/invitation-address", {
  summary: "The address an email's link was sent to",
  description:
    "For the sign-in to hold it (AUTH-09). The invitation's id is the link's own secret: whoever holds the link learns the address it was mailed to, and nothing of its organization. A link answered, expired or gone answers 404.",
  errors: ["VALIDATION_ERROR", "LINK_NOT_FOUND"],
  handler: ({ input: { query } }) => linkAddress(query.invitation),
});

mount("GET /api/v1/lapsed-invitations/{id}", {
  summary: "An invitation of the caller's own that ran out",
  description:
    "Read once its link was refused, so its page names the organization and when it lapsed. An invitation to another address, waiting, answered or cancelled answers 404.",
  errors: ["VALIDATION_ERROR", "USER_NOT_FOUND", "LINK_NOT_FOUND"],
  handler: ({ caller, input: { param } }) => lapsedInvitation(caller.user.id, param.id),
});

mount("GET /api/v1/onboarding", {
  summary: "The onboarding's form",
  description:
    "Read from the account, the link followed picking among what waits for its verified address: a share names who shared what, an invitation names who invites into which organization. A person who belongs somewhere gives a name alone; anyone else gets the maker's form.",
  errors: ["VALIDATION_ERROR", "USER_NOT_FOUND"],
  handler: ({ caller, input: { query } }) => readOnboarding(caller.user.id, query.invitation),
});

mount("POST /api/v1/onboarding", {
  summary: "Finish the onboarding",
  description:
    "Writes the name, then the first organization for a maker, or opens the shares waiting for a guest. Answers where the person lands.",
  errors: ["VALIDATION_ERROR", "USER_NOT_FOUND", "ONBOARDING_DONE", "ORGANIZATION_NAME_REQUIRED"],
  handler: ({ caller, input: { json } }) =>
    finishOnboarding({ userId: caller.user.id, sessionId: caller.sessionId }, json),
});

mount("POST /api/v1/edit-requests", {
  summary: "Ask to change a board read by its public link",
  description:
    "SHR-10 to SHR-13. The signed-in reader of a board's public link asks to change it: answered `open` when they may already, `invited` with the invitations waiting for their address into its organization, or `requested` once the request went to the board's owners, admins and editors, in the app and by email, once a day per person and board (`already` when it was sent before).",
  errors: ["VALIDATION_ERROR", "BOARD_NOT_FOUND", "RATE_LIMITED"],
  handler: ({ caller, input: { json } }) => askToEdit(caller, json),
});

export { router as accessRoutes };
