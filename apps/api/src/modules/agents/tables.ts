import type { TableDescriptor } from "../../db/table-descriptor";
import { agentGrants, agentLinkScope, agentLinks } from "./schema";

/** Listed by `db/tables.ts`, above every table of the modules `agents` reads. */
export const AGENTS_TABLES = [
  { table: agentLinks, tenancy: "tenant", lockRank: 13, secrets: [agentLinks.secretHash] },
  { table: agentLinkScope, tenancy: "tenant", lockRank: 14 },
  // Taken by one delete, which answers the row to one caller alone: no lock is held on it.
  { table: agentGrants, tenancy: "tenant" },
] as const satisfies readonly TableDescriptor[];
