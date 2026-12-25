import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { designKeys } from "./keys";
import {
  getTokenFiles,
  getTokens,
  listComponents,
  previewDesign,
  readCode,
  readComponent,
  readDelivery,
  readDeliveryChanges,
  readLibrary,
  surveyDesign,
} from "./service";

export function tokensQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.tokens(organizationId, boardId),
    queryFn: ({ signal }) =>
      getTokens(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function componentsQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.components(organizationId, boardId),
    queryFn: ({ signal }) =>
      listComponents(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function libraryQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.library(organizationId, boardId),
    queryFn: ({ signal }) =>
      readLibrary(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function componentQuery(
  organizationId: string,
  boardId: string,
  name: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.component(organizationId, boardId, name),
    queryFn: ({ signal }) =>
      readComponent(boardId, name, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function codeQuery(
  organizationId: string,
  boardId: string,
  file: string,
  at: number | null,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.code(organizationId, boardId, file, at),
    queryFn: ({ signal }) =>
      readCode(boardId, file, at, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function tokenFilesQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.tokenFiles(organizationId, boardId),
    queryFn: ({ signal }) =>
      getTokenFiles(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function deliveryQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.delivery(organizationId, boardId),
    queryFn: ({ signal }) =>
      readDelivery(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function deliveryChangesQuery(
  organizationId: string,
  boardId: string,
  file: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.deliveryChanges(organizationId, boardId, file),
    queryFn: ({ signal }) =>
      readDeliveryChanges(boardId, file, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function previewQuery(
  organizationId: string,
  boardId: string,
  file: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.preview(organizationId, boardId, file),
    queryFn: ({ signal }) =>
      previewDesign(boardId, file, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function surveyQuery(
  organizationId: string,
  boardId: string,
  page: string | null,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: designKeys.survey(organizationId, boardId, page),
    queryFn: ({ signal }) =>
      surveyDesign(boardId, page, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
