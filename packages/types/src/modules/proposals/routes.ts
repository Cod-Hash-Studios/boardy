import { idParamSchema } from "../../inputs";
import { answers, forAnyone, inOrganization, NO_CONTENT, type Routes } from "../../route-entries";
import { imageSchema } from "../screens/dto";
import {
  clientProposalsSchema,
  createdProposalLinkSchema,
  mixSchema,
  proposalDecisionSchema,
  proposalDetailSchema,
  proposalLinkSchema,
  proposalSchema,
} from "./dto";
import {
  changeProposalSchema,
  clientProposalsQuerySchema,
  createMixSchema,
  createProposalLinkSchema,
  createProposalSchema,
  decideProposalSchema,
  listProposalsQuerySchema,
  proposalImageQuerySchema,
  readMixQuerySchema,
  sendOpinionSchema,
} from "./inputs";

/**
 * Who may is the service's: `accessOf` on the board, `view` to read, `edit` to write
 * (`docs/features/proposals/proposals.md`). An agent proposes with `write_screens`, and hands on what
 * its person decided; deleting is a person's alone.
 */
export const PROPOSALS_ROUTES = {
  "GET /api/v1/boards/{id}/proposals": inOrganization(answers(proposalSchema.array()), {
    input: { param: idParamSchema, query: listProposalsQuerySchema },
    agent: "read",
  }),
  "POST /api/v1/boards/{id}/proposals": inOrganization(answers(proposalSchema, 201), {
    input: { param: idParamSchema, json: createProposalSchema },
    contract: { idempotencyKey: "optional", etag: true },
    agent: "write_screens",
  }),
  "GET /api/v1/boards/{id}/mix": inOrganization(answers(mixSchema), {
    input: { param: idParamSchema, query: readMixQuerySchema },
    agent: "never",
  }),
  "POST /api/v1/boards/{id}/mixes": inOrganization(answers(proposalSchema, 201), {
    input: { param: idParamSchema, json: createMixSchema },
    contract: { idempotencyKey: "optional", etag: true },
    agent: "never",
  }),
  "GET /api/v1/proposals/{id}": inOrganization(answers(proposalDetailSchema), {
    input: { param: idParamSchema },
    contract: { etag: true },
    agent: "read",
  }),
  "GET /api/v1/proposals/{id}/image": inOrganization(answers(imageSchema), {
    input: { param: idParamSchema, query: proposalImageQuerySchema },
    agent: "read",
  }),
  "PUT /api/v1/proposals/{id}": inOrganization(answers(proposalSchema), {
    input: { param: idParamSchema, json: changeProposalSchema },
    contract: { ifMatch: true, etag: true },
    agent: "write_screens",
  }),
  "DELETE /api/v1/proposals/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    contract: { ifMatch: true },
    agent: "never",
  }),
  "PUT /api/v1/proposals/{id}/decision": inOrganization(answers(proposalSchema), {
    input: { param: idParamSchema, json: decideProposalSchema },
    contract: { ifMatch: true, etag: true },
    agent: "write_screens",
  }),
  "GET /api/v1/boards/{id}/decisions": inOrganization(answers(proposalDecisionSchema.array()), {
    input: { param: idParamSchema },
    agent: "read",
  }),
  // PRP-19: a client's link is a sharing: who may share makes it and takes it back, never an agent.
  "GET /api/v1/boards/{id}/proposal-links": inOrganization(answers(proposalLinkSchema.array()), {
    input: { param: idParamSchema },
    act: "share",
    agent: "never",
  }),
  "POST /api/v1/boards/{id}/proposal-links": inOrganization(
    answers(createdProposalLinkSchema, 201),
    {
      input: { param: idParamSchema, json: createProposalLinkSchema },
      act: "share",
      contract: { idempotencyKey: "required", shownOnce: ["token"] },
      agent: "never",
    },
  ),
  "DELETE /api/v1/proposal-links/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    act: "share",
    agent: "never",
  }),
  "GET /api/v1/public/proposals": forAnyone(answers(clientProposalsSchema), {
    input: { query: clientProposalsQuerySchema },
  }),
  "POST /api/v1/public/proposals/opinions": forAnyone(NO_CONTENT, {
    input: { json: sendOpinionSchema },
  }),
} as const satisfies Routes;
