import type { TableDescriptor } from "../../db/table-descriptor";
import { throttle, throttleBucket } from "./schema";

export const RATE_LIMIT_TABLES = [
  { table: throttle, tenancy: "global" },
  { table: throttleBucket, tenancy: "global" },
] as const satisfies readonly TableDescriptor[];
