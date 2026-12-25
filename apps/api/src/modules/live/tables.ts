import type { TableDescriptor } from "../../db/table-descriptor";
import { liveContext } from "./schema";

/** Listed by `db/tables.ts`. Never locked: a tab writes its own row alone. */
export const LIVE_TABLES = [
  { table: liveContext, tenancy: "tenant" },
] as const satisfies readonly TableDescriptor[];
