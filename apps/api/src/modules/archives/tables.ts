import type { TableDescriptor } from "../../db/table-descriptor";
import { archiveEntries } from "./schema";

/**
 * Listed by `db/tables.ts`. Locked after the project, the board, its pages and its nodes it names, never
 * before (the project, the board, a page, a node, then the entry, by id), so a version's restore and a
 * purge cannot deadlock; a kind's `hold()` takes what its restore changes before the entry.
 */
export const ARCHIVES_TABLES = [
  {
    table: archiveEntries,
    tenancy: "tenant",
    lockRank: 10,
    unkeyed: [
      {
        column: archiveEntries.subjectId,
        reason:
          "a row of whichever module owns its kind, above `archives`: the entry goes with that row's restore or purge",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
