import type { CursorPage, QueryOf } from "@app/types";
import type { AuditEntryDTO } from "@app/types/modules/audit/dto";
import { call, type MadeIn } from "../../api-client";

/** Read-only: a client that could add an entry could record something that never happened. */
export async function listAudit(
  input: QueryOf<"GET /api/v1/audit">,
  options: MadeIn,
): Promise<CursorPage<AuditEntryDTO>> {
  const { data, page } = await call("GET /api/v1/audit", { query: input }, options);
  return { items: data, nextCursor: page.nextCursor };
}
