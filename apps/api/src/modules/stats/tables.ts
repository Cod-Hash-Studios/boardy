import type { TableDescriptor } from "../../db/table-descriptor";
import { statsActivityDays, statsDaily, statsRawEvents, statsRawViews, statsSalts } from "./schema";

/** Listed by `db/tables.ts`. */
export const STATS_TABLES = [
  { table: statsSalts, tenancy: "global" },
  { table: statsRawViews, tenancy: "global" },
  { table: statsRawEvents, tenancy: "global" },
  { table: statsDaily, tenancy: "global" },
  { table: statsActivityDays, tenancy: "person", owner: statsActivityDays.personId },
] as const satisfies readonly TableDescriptor[];
