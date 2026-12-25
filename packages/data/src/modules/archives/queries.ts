import { infiniteQueryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { archivesKeys } from "./keys";
import { listArchives } from "./service";

export const ARCHIVES_PAGE_SIZE = 20;

export function archivesListQuery(organizationId: string, options: ApiRequestOptions = {}) {
  const input = { limit: ARCHIVES_PAGE_SIZE };
  return infiniteQueryOptions({
    queryKey: archivesKeys.list(organizationId, input),
    queryFn: ({ pageParam, signal }) =>
      listArchives(
        { ...input, cursor: pageParam },
        { ...options, signal, organization: organizationId },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: TTL.SHARED,
  });
}
