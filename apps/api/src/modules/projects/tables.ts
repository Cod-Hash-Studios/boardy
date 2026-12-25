import type { TableDescriptor } from "../../db/table-descriptor";
import { projects } from "./schema";

/**
 * Listed by `db/tables.ts`. Locked after the shares it is read with, and before the archives' entry
 * that names it: a restore or a purge, which lock the entry first, change the row without locking it.
 */
export const PROJECTS_TABLES = [
  { table: projects, tenancy: "tenant", lockRank: 6 },
] as const satisfies readonly TableDescriptor[];
