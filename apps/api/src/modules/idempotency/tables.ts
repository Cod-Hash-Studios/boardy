import type { TableDescriptor } from "../../db/table-descriptor";
import { idempotencyKey } from "./schema";

export const IDEMPOTENCY_TABLES = [
  {
    table: idempotencyKey,
    tenancy: "person",
    owner: idempotencyKey.userId,
    unkeyed: [
      {
        column: idempotencyKey.agentLinkId,
        reason:
          "an agent link's, of `agents`, a module above this one: the key goes with its person, and expires",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
