import type { TableDescriptor } from "../../db/table-descriptor";
import { designChanges, designOrigins } from "./schema";

/**
 * Listed by `db/tables.ts`. A change is written once, then undone once by one statement, and an
 * origin written under its board's lock: none is locked.
 */
export const DESIGN_TABLES = [
  { table: designChanges, tenancy: "tenant" },
  {
    table: designOrigins,
    tenancy: "tenant",
    unkeyed: [
      {
        column: designOrigins.sourceBoardId,
        reason:
          "the board taken from, whose writes a key would wait on while the take holds its own: two boards taking from each other would lock; one purged is read as one out of sight",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
