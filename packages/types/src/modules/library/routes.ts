import { answers, inOrganization, type Routes } from "../../route-entries";
import { libraryCardSchema, libraryReferenceSchema } from "./dto";
import { libraryParamSchema, libraryQuerySchema, searchLibrarySchema } from "./inputs";

/** Ours and the same for all: in an organization only because an agent's link is let in nowhere else. */
export const LIBRARY_ROUTES = {
  "GET /api/v1/library": inOrganization(answers(libraryCardSchema.array()), {
    input: { query: searchLibrarySchema },
    agent: "read",
  }),
  "GET /api/v1/library/{id}": inOrganization(answers(libraryReferenceSchema), {
    input: { param: libraryParamSchema, query: libraryQuerySchema },
    agent: "read",
  }),
} as const satisfies Routes;
