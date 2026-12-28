import { idParamSchema } from "../../inputs";
import { answers, inOrganization, type Routes } from "../../route-entries";
import { playSchema } from "../boards/dto";
import { restoredSchema, screenVersionSchema, versionDetailSchema, versionSchema } from "./dto";
import { deliverSchema, nameVersionSchema, versionQuerySchema } from "./inputs";

/**
 * Who may is the service's: `accessOf` on the version's board, `view` to look, `edit` to name and
 * restore (`docs/features/versions/history.md`). An agent reads the history, and restores with
 * `arrange`, and with `delete` or `write_screens` as what the restore changes asks, which the service
 * holds; a name is a person's to give, and so is saying what is delivered, by who may `comment`.
 */
export const VERSIONS_ROUTES = {
  "GET /api/v1/boards/{id}/versions": inOrganization(answers(versionSchema.array()), {
    input: { param: idParamSchema },
    agent: "read",
  }),
  "GET /api/v1/versions/{id}": inOrganization(answers(versionDetailSchema), {
    input: { param: idParamSchema, query: versionQuerySchema },
    agent: "read",
  }),
  "GET /api/v1/versions/{id}/play": inOrganization(answers(playSchema), {
    input: { param: idParamSchema, query: versionQuerySchema },
    agent: "never",
  }),
  "GET /api/v1/screens/{id}/versions": inOrganization(answers(screenVersionSchema.array()), {
    input: { param: idParamSchema },
    agent: "never",
  }),
  "POST /api/v1/boards/{id}/versions": inOrganization(answers(versionSchema, 201), {
    input: { param: idParamSchema, json: nameVersionSchema },
    contract: { idempotencyKey: "optional" },
    agent: "never",
  }),
  "POST /api/v1/boards/{id}/deliveries": inOrganization(answers(versionSchema, 201), {
    input: { param: idParamSchema, json: deliverSchema },
    contract: { idempotencyKey: "optional" },
    agent: "never",
  }),
  "POST /api/v1/versions/{id}/restore": inOrganization(answers(restoredSchema), {
    input: { param: idParamSchema },
    contract: { idempotencyKey: "required" },
    agent: "arrange",
  }),
} as const satisfies Routes;
