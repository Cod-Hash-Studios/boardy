import { idParamSchema } from "../../inputs";
import { answers, inOrganization, NO_CONTENT, type Routes } from "../../route-entries";
import { projectRulesSchema, projectSchema } from "./dto";
import { createProjectSchema, putProjectRulesSchema, updateProjectSchema } from "./inputs";

export const PROJECTS_ROUTES = {
  // Every member reads them all; a guest, those shared, or holding a board shared (PRJ-07).
  "GET /api/v1/projects": inOrganization(answers(projectSchema.array()), { agent: "read" }),
  "POST /api/v1/projects": inOrganization(answers(projectSchema, 201), {
    input: { json: createProjectSchema },
    act: "createProject",
    contract: { idempotencyKey: "optional" },
    agent: "manage",
  }),
  "GET /api/v1/projects/{id}": inOrganization(answers(projectSchema), {
    input: { param: idParamSchema },
    contract: { etag: true },
    agent: "read",
  }),
  // `edit` on the project: the service decides, a guest's share included.
  "PATCH /api/v1/projects/{id}": inOrganization(answers(projectSchema), {
    input: { param: idParamSchema, json: updateProjectSchema },
    contract: { ifMatch: true },
    agent: "manage",
  }),
  "DELETE /api/v1/projects/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    act: "createProject",
    agent: "delete",
  }),
  "GET /api/v1/projects/{id}/rules": inOrganization(answers(projectRulesSchema), {
    input: { param: idParamSchema },
    agent: "read",
  }),
  "PUT /api/v1/projects/{id}/rules": inOrganization(answers(projectRulesSchema), {
    input: { param: idParamSchema, json: putProjectRulesSchema },
    contract: { idempotencyKey: "required" },
    agent: "write_screens",
  }),
} as const satisfies Routes;
