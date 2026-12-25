import { idParamSchema } from "../../inputs";
import { answers, inOrganization, type Routes } from "../../route-entries";
import {
  componentChangedSchema,
  componentDetailSchema,
  componentsSchema,
  deliveryChangesSchema,
  deliverySchema,
  designBroughtSchema,
  designChangeResultSchema,
  designCheckSchema,
  designCodeSchema,
  designLibrarySchema,
  designPreviewSchema,
  designSurveySchema,
  designTakenSchema,
  designTokensSchema,
  designUndoneSchema,
  tokenFilesSchema,
  tokensChangedSchema,
  tokensImportedSchema,
} from "./dto";
import {
  componentChangeSchema,
  componentParamSchema,
  deliveryChangesQuerySchema,
  designChangeSchema,
  designCheckQuerySchema,
  designCodeQuerySchema,
  designKitSchema,
  designPreviewQuerySchema,
  designSurveyQuerySchema,
  designTakeSchema,
  tokensChangeSchema,
  tokensImportSchema,
} from "./inputs";

/** Who may is the service's: `view` on the board to survey it, `edit` to change it (`docs/features/design/design-system.md`). */
export const DESIGN_ROUTES = {
  "GET /api/v1/boards/{id}/design-survey": inOrganization(answers(designSurveySchema), {
    agent: "read",
    input: { param: idParamSchema, query: designSurveyQuerySchema },
  }),
  "GET /api/v1/boards/{id}/design-tokens": inOrganization(answers(designTokensSchema), {
    agent: "read",
    input: { param: idParamSchema },
  }),
  "GET /api/v1/boards/{id}/design-tokens/files": inOrganization(answers(tokenFilesSchema), {
    agent: "read",
    input: { param: idParamSchema },
  }),
  "POST /api/v1/boards/{id}/design-tokens/changes": inOrganization(answers(tokensChangedSchema), {
    agent: "write_screens",
    input: { param: idParamSchema, json: tokensChangeSchema },
    contract: { idempotencyKey: "required" },
  }),
  "POST /api/v1/boards/{id}/design-tokens/imports": inOrganization(answers(tokensImportedSchema), {
    agent: "write_screens",
    input: { param: idParamSchema, json: tokensImportSchema },
    contract: { idempotencyKey: "required" },
  }),
  "POST /api/v1/boards/{id}/design-kits": inOrganization(answers(designBroughtSchema), {
    // Offered to a person: an agent writes its own files.
    agent: "never",
    input: { param: idParamSchema, json: designKitSchema },
    contract: { idempotencyKey: "required" },
  }),
  "GET /api/v1/boards/{id}/design-library": inOrganization(answers(designLibrarySchema), {
    agent: "never",
    input: { param: idParamSchema },
  }),
  "POST /api/v1/boards/{id}/design-library": inOrganization(answers(designTakenSchema), {
    // A person's choice between two boards, as a kit is: an agent writes its own files.
    agent: "never",
    input: { param: idParamSchema, json: designTakeSchema },
    contract: { idempotencyKey: "required" },
  }),
  "GET /api/v1/boards/{id}/design-preview": inOrganization(answers(designPreviewSchema), {
    agent: "read",
    input: { param: idParamSchema, query: designPreviewQuerySchema },
  }),
  "GET /api/v1/boards/{id}/delivery": inOrganization(answers(deliverySchema), {
    input: { param: idParamSchema },
    agent: "read",
  }),
  "GET /api/v1/boards/{id}/delivery-changes": inOrganization(answers(deliveryChangesSchema), {
    input: { param: idParamSchema, query: deliveryChangesQuerySchema },
    agent: "read",
  }),
  "GET /api/v1/boards/{id}/design-code": inOrganization(answers(designCodeSchema), {
    agent: "read",
    input: { param: idParamSchema, query: designCodeQuerySchema },
  }),
  "GET /api/v1/boards/{id}/components": inOrganization(answers(componentsSchema), {
    agent: "read",
    input: { param: idParamSchema },
  }),
  "GET /api/v1/boards/{id}/components/{name}": inOrganization(answers(componentDetailSchema), {
    agent: "read",
    input: { param: componentParamSchema },
  }),
  "POST /api/v1/boards/{id}/components/{name}/changes": inOrganization(
    answers(componentChangedSchema),
    {
      agent: "write_screens",
      input: { param: componentParamSchema, json: componentChangeSchema },
      contract: { idempotencyKey: "required" },
    },
  ),
  "GET /api/v1/boards/{id}/design-check": inOrganization(answers(designCheckSchema), {
    agent: "read",
    input: { param: idParamSchema, query: designCheckQuerySchema },
  }),
  "POST /api/v1/boards/{id}/design-changes": inOrganization(answers(designChangeResultSchema), {
    agent: "write_screens",
    input: { param: idParamSchema, json: designChangeSchema },
    contract: { idempotencyKey: "required" },
  }),
  "POST /api/v1/design-changes/{id}/undo": inOrganization(answers(designUndoneSchema), {
    agent: "write_screens",
    input: { param: idParamSchema },
    contract: { idempotencyKey: "required" },
  }),
} as const satisfies Routes;
