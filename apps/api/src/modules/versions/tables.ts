import type { TableDescriptor } from "../../db/table-descriptor";
import { boardVersionErasures, boardVersions } from "./schema";

/** Listed by `db/tables.ts`. A version is written once and read: none is locked. */
export const VERSIONS_TABLES = [
  {
    table: boardVersions,
    tenancy: "tenant",
    unkeyed: [
      {
        column: boardVersions.agentLinkId,
        reason:
          "an agent link, of `agents`, which depends on this module: a version keeps the id of the link whose pass it closes, and its name beside it",
      },
    ],
  },
  {
    table: boardVersionErasures,
    tenancy: "tenant",
    unkeyed: [
      {
        column: boardVersionErasures.subjectId,
        reason:
          "what was deleted for good: its row is gone, and its id alone keeps it out of the versions",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
