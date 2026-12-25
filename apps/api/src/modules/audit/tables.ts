import type { TableDescriptor } from "../../db/table-descriptor";
import { auditLog } from "./schema";

export const AUDIT_TABLES = [
  {
    table: auditLog,
    tenancy: "tenant",
    unkeyed: [
      {
        column: auditLog.actorAgentLinkId,
        reason:
          "the agent link that acted, of `agents`, a module above this one: kept with the history, as `actor_label` is",
      },
      {
        column: auditLog.targetId,
        reason:
          "names what an entry is about, in any table, and outlives it: the history of a deleted row",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
