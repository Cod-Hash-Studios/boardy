import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { ADDRESS_REFRESH_MS } from "../boards/queries";
import { screenKeys } from "./keys";
import {
  getBounds,
  getCopyDestinations,
  getExport,
  getOutline,
  getPlay,
  getScreenFile,
  getScreenTree,
  getVariables,
} from "./service";

export function playQuery(
  organizationId: string,
  boardId: string,
  pageId?: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: screenKeys.play(organizationId, boardId, pageId ?? null),
    queryFn: ({ signal }) =>
      getPlay(boardId, pageId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
    refetchInterval: ADDRESS_REFRESH_MS,
  });
}

/** Asked every second while pending, until it is ready or failed. */
export function exportQuery(organizationId: string, id: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: screenKeys.export(organizationId, id),
    queryFn: ({ signal }) => getExport(id, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
    refetchInterval: (query) => (query.state.data?.status === "pending" ? 1000 : false),
  });
}

/** BRD-47: where a board may go, read as its copy is asked for. */
export function copyDestinationsQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: screenKeys.copyDestinations(organizationId, boardId),
    queryFn: ({ signal }) =>
      getCopyDestinations(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function screenTreeQuery(
  organizationId: string,
  boardId: string,
  path: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: screenKeys.tree(organizationId, boardId, path),
    queryFn: ({ signal }) =>
      getScreenTree(boardId, path, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function screenFileQuery(
  organizationId: string,
  boardId: string,
  path: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: screenKeys.file(organizationId, boardId, path),
    queryFn: ({ signal }) =>
      getScreenFile(boardId, path, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function variablesQuery(
  organizationId: string,
  projectId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: screenKeys.variables(organizationId, projectId),
    queryFn: ({ signal }) =>
      getVariables(projectId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function outlineQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: screenKeys.outline(organizationId, boardId),
    queryFn: ({ signal }) =>
      getOutline(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function boundsQuery(organizationId: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: screenKeys.bounds(organizationId),
    queryFn: ({ signal }) => getBounds({ ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
