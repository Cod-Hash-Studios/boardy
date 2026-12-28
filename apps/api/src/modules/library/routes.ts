import { moduleRoutes } from "../routing";
import { readReference, searchLibrary } from "./service";

const { router, mount } = moduleRoutes("library");

mount("GET /api/v1/library", {
  summary: "Search the library of references",
  description:
    "Real sites and apps chosen by us, the same for everyone, the nearest to `words` first: what the person wants to make, in English or in French, its trade, its screen, its look and its colours read in it. `type` keeps one use of a screen alone, a dashboard or a checkout, and `device` what its picture is drawn for. Without words, a varied walk through them all. Each answers with its site's name and address, which are shown wherever its picture is. Empty on a server that ships no library.",
  handler: ({ input: { query } }) => searchLibrary(query),
});

mount("GET /api/v1/library/{id}", {
  summary: "Read a reference",
  description:
    "A reference whole: its pictures, what may be kept of it, and its recipe, how it is made in measures.",
  errors: ["NOT_FOUND"],
  handler: ({ input: { param, query } }) => readReference(param.id, query.embed),
});

export { router as libraryRoutes };
