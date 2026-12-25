import { cursorPageSchema, idParamSchema } from "../../inputs";
import { answers, inOrganization, NO_CONTENT, pages, type Routes } from "../../route-entries";
import { archiveEntrySchema, restoredSchema } from "./dto";

export const ARCHIVES_ROUTES = {
  "GET /api/v1/archives": inOrganization(pages(archiveEntrySchema), {
    input: { query: cursorPageSchema },
    act: "readArchives",
    agent: "never",
  }),
  "POST /api/v1/archives/{id}/restore": inOrganization(answers(restoredSchema), {
    input: { param: idParamSchema },
    act: "restoreArchived",
    contract: { idempotencyKey: "optional" },
    agent: "never",
  }),
  "DELETE /api/v1/archives/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    act: "purgeArchived",
    agent: "never",
  }),
} as const satisfies Routes;
