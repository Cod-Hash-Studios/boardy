import { idParamSchema } from "../../inputs";
import { answers, inOrganization, NO_CONTENT, ofPerson, type Routes } from "../../route-entries";
import {
  agentLinkSchema,
  connectorClientNameSchema,
  connectorGrantSchema,
  createdAgentLinkSchema,
} from "./dto";
import {
  connectorClientQuerySchema,
  createAgentLinkSchema,
  grantConnectorSchema,
  updateAgentLinkSchema,
} from "./inputs";

/**
 * A link is managed by a person alone, never by an agent (`agent: "never"`): a link making links
 * would outlive what its person opened. Who may is the service's: their own, `owner` and `admin`
 * every one (`manageAgentLinks`).
 */
export const AGENTS_ROUTES = {
  "GET /api/v1/agent-links": inOrganization(answers(agentLinkSchema.array()), {
    agent: "never",
  }),
  "POST /api/v1/agent-links": inOrganization(answers(createdAgentLinkSchema, 201), {
    input: { json: createAgentLinkSchema },
    contract: { idempotencyKey: "required", shownOnce: ["secret"] },
    agent: "never",
  }),
  // AGT-03: who asks, its signature and its address checked before the page shows either.
  "GET /api/v1/connector-client": ofPerson(answers(connectorClientNameSchema), {
    input: { query: connectorClientQuerySchema },
  }),
  // AGT-03: the person agrees to a connector that signs in by OAuth; its code is answered once.
  "POST /api/v1/agent-links/grants": inOrganization(answers(connectorGrantSchema, 201), {
    input: { json: grantConnectorSchema },
    contract: { idempotencyKey: "required", shownOnce: ["redirectTo"] },
    agent: "never",
  }),
  "PATCH /api/v1/agent-links/{id}": inOrganization(answers(agentLinkSchema), {
    input: { param: idParamSchema, json: updateAgentLinkSchema },
    contract: { ifMatch: true },
    agent: "never",
  }),
  "DELETE /api/v1/agent-links/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    agent: "never",
  }),
} as const satisfies Routes;
