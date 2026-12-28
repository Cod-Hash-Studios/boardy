import { idParamSchema } from "../../inputs";
import {
  answers,
  inOrganization,
  listens,
  NO_CONTENT,
  ofPerson,
  type Routes,
} from "../../route-entries";
import {
  hostedAgentSchema,
  hostedRunAnswerSchema,
  hostedRunEventSchema,
  hostedSignInSchema,
} from "./dto";
import { beginHostedSignInSchema, hostedCodeSchema, hostedRunInputSchema } from "./inputs";

/**
 * Each serves the person signed in and nobody else: their plan draws what they ask, never what an
 * organization, an agent's link or an operator acting as them does. The stream alone names an
 * organization, as every stream does, and answers their own run there.
 */
export const HOSTED_ROUTES = {
  "GET /api/v1/hosted-agent": ofPerson(answers(hostedAgentSchema)),
  "POST /api/v1/hosted-agent/sign-in": ofPerson(answers(hostedSignInSchema), {
    input: { json: beginHostedSignInSchema },
  }),
  // No idempotency key: its record would hold a print of the code.
  "POST /api/v1/hosted-agent/sign-in/code": ofPerson(answers(hostedAgentSchema), {
    input: { json: hostedCodeSchema },
  }),
  "DELETE /api/v1/hosted-agent": ofPerson(NO_CONTENT),
  "POST /api/v1/hosted-agent/runs": ofPerson(answers(hostedRunAnswerSchema), {
    input: { json: hostedRunInputSchema },
  }),
  "DELETE /api/v1/hosted-agent/runs/{id}": ofPerson(NO_CONTENT, {
    input: { param: idParamSchema },
  }),
  "POST /api/v1/boards/{id}/hosted-run": inOrganization(listens(hostedRunEventSchema), {
    input: { param: idParamSchema },
    agent: "never",
  }),
} as const satisfies Routes;
