import type { TableDescriptor } from "../../db/table-descriptor";
import { broadcasts } from "./schema";

export const BROADCASTS_TABLES = [
  // A write and a fan-out batch lock its row, after the recipients' `user`
  // rows and before the notifications they write.
  {
    table: broadcasts,
    tenancy: "global",
    lockRank: 4,
    unkeyed: [
      {
        column: broadcasts.fanoutCursor,
        reason: "a position in the recipients' order, the last id written, not a reference to keep",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
