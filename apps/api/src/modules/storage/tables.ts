import type { TableDescriptor } from "../../db/table-descriptor";
import { storedObjects } from "./schema";

/** `global`, since the sweep reads the ledger across every organization (`./schema.ts`). */
export const STORAGE_TABLES = [
  {
    table: storedObjects,
    tenancy: "global",
    unkeyed: [
      {
        column: storedObjects.organizationId,
        reason:
          "kept once its organization is purged, so the sweep finds the object under its prefix and deletes it",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
