import type { TableDescriptor } from "../../db/table-descriptor";
import { boardNodes, boardPages, boardPublications, boards } from "./schema";

/**
 * Listed by `db/tables.ts`. Locked after the projects they belong to and before the archives' entry
 * that names one: a board before its pages, a page before its nodes, so a batch and a page's rename
 * never wait on each other crosswise; `locked()` refuses the inverse.
 */
export const BOARDS_TABLES = [
  {
    table: boards,
    tenancy: "tenant",
    lockRank: 7,
    unkeyed: [
      {
        column: boards.openPassLinkId,
        reason:
          "an agent link, of `agents`, which depends on this module: the pass under way names its link until `versions` keeps it, a link revoked or gone meanwhile closing it all the same",
      },
    ],
  },
  { table: boardPages, tenancy: "tenant", lockRank: 8 },
  { table: boardNodes, tenancy: "tenant", lockRank: 9 },
  {
    table: boardPublications,
    tenancy: "tenant",
    unkeyed: [
      {
        column: boardPublications.startScreenId,
        reason:
          "a screen, of `screens`, which depends on this module: one archived, moved or gone starts nothing, and the prototype starts where its page does",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
