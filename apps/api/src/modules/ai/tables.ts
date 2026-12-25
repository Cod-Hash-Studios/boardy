import type { TableDescriptor } from "../../db/table-descriptor";
import { aiActions, aiBudgets, aiProposals, aiReservations, aiRuns } from "./schema";

export const AI_TABLES = [
  { table: aiActions, tenancy: "tenant" },
  { table: aiReservations, tenancy: "tenant", lockRank: 3 },
  { table: aiBudgets, tenancy: "tenant", lockRank: 3 },
  // Locked by its decision before the row it writes.
  {
    table: aiProposals,
    tenancy: "tenant",
    lockRank: 3,
    unkeyed: [
      {
        column: aiProposals.subjectId,
        reason:
          "names its subject in any module's table, by its type: deleteSubject() deletes it with that row",
      },
    ],
  },
  // Locked by its settlement before the rows its settler writes (`./runs.ts`).
  {
    table: aiRuns,
    tenancy: "tenant",
    lockRank: 3,
    unkeyed: [
      {
        column: aiRuns.subjectId,
        reason:
          "names the row of its task's module, in any module's table: its settler finds it gone and settles nothing",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
