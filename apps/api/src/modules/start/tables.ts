import type { TableDescriptor } from "../../db/table-descriptor";
import { starts } from "./schema";

/** Listed by `db/tables.ts`: a person's own row, whichever organization its board is in. */
export const START_TABLES = [
  { table: starts, tenancy: "person", owner: starts.userId },
] as const satisfies readonly TableDescriptor[];
