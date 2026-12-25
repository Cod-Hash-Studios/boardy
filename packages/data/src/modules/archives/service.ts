import type { CursorPage, QueryOf } from "@app/types";
import type { ArchiveEntryDTO } from "@app/types/modules/archives/dto";
import { call, type MadeIn } from "../../api-client";
import { afterItsWait } from "../../retry";

export async function listArchives(
  input: QueryOf<"GET /api/v1/archives">,
  options: MadeIn,
): Promise<CursorPage<ArchiveEntryDTO>> {
  const { data, page } = await call("GET /api/v1/archives", { query: input }, options);
  return { items: data, nextCursor: page.nextCursor };
}

/** A restore racing its board's purge is aborted (their locks are taken in two orders, accepted). */
export async function restoreArchived(id: string, options: MadeIn) {
  const { data } = await afterItsWait("SERVICE_UNAVAILABLE", () =>
    call("POST /api/v1/archives/{id}/restore", { params: { id } }, options),
  );
  return data;
}

export async function purgeArchived(id: string, options: MadeIn): Promise<void> {
  await afterItsWait("SERVICE_UNAVAILABLE", () =>
    call("DELETE /api/v1/archives/{id}", { params: { id } }, options),
  );
}
