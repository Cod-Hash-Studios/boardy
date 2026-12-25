import type { TableDescriptor } from "../../db/table-descriptor";
import { shares } from "./schema";

/** Listed by `db/tables.ts`. Locked after the memberships and invitations it follows. */
export const ACCESS_TABLES = [
  {
    table: shares,
    tenancy: "tenant",
    lockRank: 4,
    unkeyed: [
      {
        column: shares.projectId,
        reason:
          "a row of `projects`, a module above `access`: its purge deletes the shares through `archives`' subscribers",
      },
      {
        column: shares.boardId,
        reason:
          "a row of `boards`, a module above `access`: its purge deletes the shares through `archives`' subscribers",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
