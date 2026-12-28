import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { versionsKeys } from "./keys";
import { getVersion, listVersions, playVersion, screenVersions } from "./service";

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

/** A version's page as it is played, its addresses signed again as they are read. */
export function versionPlayQuery(
  organizationId: string,
  boardId: string,
  id: string,
  pageId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: versionsKeys.play(organizationId, boardId, id, pageId),
    queryFn: ({ signal }) =>
      playVersion(id, pageId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.PRIVATE,
  });
}

export function screenVersionsQuery(
  organizationId: string,
  boardId: string,
  screenId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: versionsKeys.ofScreen(organizationId, boardId, screenId),
    queryFn: ({ signal }) =>
      screenVersions(screenId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
