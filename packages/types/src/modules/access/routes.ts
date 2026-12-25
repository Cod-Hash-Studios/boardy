import { idParamSchema } from "../../inputs";
import {
  answers,
  forAnyone,
  inOrganization,
  NO_CONTENT,
  ofPerson,
  type Routes,
} from "../../route-entries";
import {
  editRequestAnswerSchema,
  invitationAddressSchema,
  landingSchema,
  lapsedInvitationSchema,
  onboardingSchema,
  shareSchema,
  sharesSchema,
  targetPlaceSchema,
} from "./dto";
import {
  createShareSchema,
  editRequestSchema,
  finishOnboardingSchema,
  invitationAddressQuerySchema,
  onboardingQuerySchema,
  updateShareSchema,
} from "./inputs";

export const ACCESS_ROUTES = {
  "GET /api/v1/projects/{id}/shares": inOrganization(answers(sharesSchema), {
    input: { param: idParamSchema },
    agent: "never",
  }),
  "GET /api/v1/boards/{id}/shares": inOrganization(answers(sharesSchema), {
    input: { param: idParamSchema },
    agent: "never",
  }),
  "POST /api/v1/shares": inOrganization(answers(shareSchema, 201), {
    input: { json: createShareSchema },
    act: "share",
    contract: { idempotencyKey: "optional" },
    agent: "invite",
  }),
  "PATCH /api/v1/shares/{id}": inOrganization(answers(shareSchema), {
    input: { param: idParamSchema, json: updateShareSchema },
    act: "share",
    contract: { ifMatch: true },
    agent: "invite",
  }),
  // Anyone may leave their own share (SHR-09): no act, the service asks for `share` on another's.
  "DELETE /api/v1/shares/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    agent: "invite",
  }),
  // A link names a project or a board, not its organization: read once, then named by every request.
  "GET /api/v1/projects/{id}/organization": ofPerson(answers(targetPlaceSchema), {
    input: { param: idParamSchema },
  }),
  "GET /api/v1/boards/{id}/organization": ofPerson(answers(targetPlaceSchema), {
    input: { param: idParamSchema },
  }),
  "GET /api/v1/landing": ofPerson(answers(landingSchema)),
  // AUTH-09: whoever holds the link learns the address it was mailed to, nothing more.
  "GET /api/v1/public/invitation-address": forAnyone(answers(invitationAddressSchema), {
    input: { query: invitationAddressQuerySchema },
  }),
  // A refused invitation link of the caller's own says it ran out, for what and since when.
  "GET /api/v1/lapsed-invitations/{id}": ofPerson(answers(lapsedInvitationSchema), {
    input: { param: idParamSchema },
  }),
  "GET /api/v1/onboarding": ofPerson(answers(onboardingSchema), {
    input: { query: onboardingQuerySchema },
  }),
  "POST /api/v1/onboarding": ofPerson(answers(landingSchema), {
    input: { json: finishOnboardingSchema },
  }),
  // SHR-10 to SHR-13: the reader of a public link, signed in, asks to change its board.
  "POST /api/v1/edit-requests": ofPerson(answers(editRequestAnswerSchema), {
    input: { json: editRequestSchema },
  }),
} as const satisfies Routes;
