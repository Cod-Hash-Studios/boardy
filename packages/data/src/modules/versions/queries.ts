import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { versionsKeys } from "./keys";
import { getVersion, listVersions } from "./service";

export function versionsQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: versionsKeys.board(organizationId, boardId),
    queryFn: ({ signal }) =>
      listVersions(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

/** A version's page: what it held never changes, what became of its screens does. */
export function versionQuery(
  organizationId: string,
  boardId: string,
  id: string,
  pageId: string | null,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: versionsKeys.detail(organizationId, boardId, id, pageId),
    queryFn: ({ signal }) =>
      getVersion(id, pageId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
