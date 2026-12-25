import type { TableDescriptor } from "../../db/table-descriptor";
import { comments, commentThreads } from "./schema";

/** Listed by `db/tables.ts`. Ranked past `agents`' links, which lock theirs before taking a thread back. */
export const COMMENTS_TABLES = [
  {
    table: commentThreads,
    tenancy: "tenant",
    lockRank: 15,
    unkeyed: [
      {
        column: commentThreads.handedToAgentLinkId,
        reason:
          "an agent link, of `agents`, which depends on this module: its withdrawal takes its threads back (`unhandThreadsOf`), and a link gone with its person's account reads as none",
      },
    ],
  },
  {
    table: comments,
    tenancy: "tenant",
    lockRank: 16,
    unkeyed: [
      {
        column: comments.authorAgentLinkId,
        reason:
          "an agent link, of `agents`, which depends on this module: a remark keeps its writer's id, named while the link's row is kept",
      },
    ],
  },
] as const satisfies readonly TableDescriptor[];
