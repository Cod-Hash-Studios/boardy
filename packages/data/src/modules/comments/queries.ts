import type { ThreadState } from "@app/types/modules/comments/inputs";
import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { commentsKeys } from "./keys";
import { listThreads } from "./service";

/** A board's threads: read again on a change heard live, and when others write (`TTL.SHARED`). */
export function threadsQuery(
  organizationId: string,
  boardId: string,
  state: ThreadState,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: commentsKeys.threads(organizationId, boardId, state),
    queryFn: ({ signal }) =>
      listThreads(boardId, state, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
