import type { BoardDTO } from "@app/types/modules/boards/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { boardKeys } from "./keys";

/**
 * Read again before the screens' signed addresses lapse (`SCREEN_LIMITS.addressSeconds`, rounded up
 * to a window): a board left open keeps live frames and images, never a dead address.
 */
export const ADDRESS_REFRESH_MS = (SCREEN_LIMITS.addressSeconds * 1000) / 2;

import {
  getBoard,
  getPublicLink,
  listBoards,
  listPublications,
  recentBoards,
  searchBoards,
} from "./service";

export function boardSearchQuery(
  organizationId: string,
  q: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: boardKeys.found(organizationId, q),
    queryFn: ({ signal }) => searchBoards(q, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function recentBoardsQuery(organizationId: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: boardKeys.recent(organizationId),
    queryFn: ({ signal }) => recentBoards({ ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
    refetchInterval: ADDRESS_REFRESH_MS,
  });
}

export function boardsQuery(
  organizationId: string,
  projectId: string,
  q = "",
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: boardKeys.search(organizationId, projectId, q),
    queryFn: ({ signal }) =>
      listBoards(projectId, q, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
    refetchInterval: ADDRESS_REFRESH_MS,
  });
}

export function boardQuery(
  organizationId: string,
  id: string,
  pageId?: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: [...boardKeys.detail(organizationId, id), { pageId: pageId ?? null }] as const,
    // Read again, it is asked with the answer this key already holds, which the API sends back
    // only where it changed: a realtime stream connecting, a change's echo and the addresses'
    // refresh then cost a few hundred bytes, not the page.
    queryFn: ({ signal, client, queryKey }) =>
      getBoard(
        id,
        pageId,
        { ...options, signal, organization: organizationId },
        client.getQueryData<BoardDTO>(queryKey),
      ),
    staleTime: TTL.SHARED,
    refetchInterval: ADDRESS_REFRESH_MS,
  });
}

/** BRD-41: a board's public link, read by who may share it. */
export function publicLinkQuery(
  organizationId: string,
  id: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: boardKeys.publicLink(organizationId, id),
    queryFn: ({ signal }) =>
      getPublicLink(id, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

/** BRD-70: a board's published prototypes, read by who may share it. */
export function publicationsQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: boardKeys.publications(organizationId, boardId),
    queryFn: ({ signal }) =>
      listPublications(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
