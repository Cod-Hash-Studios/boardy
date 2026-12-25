import type { QueryOf } from "@app/types";
import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { ADDRESS_REFRESH_MS } from "../boards/queries";
import { proposalsKeys } from "./keys";
import { listProposalLinks, listProposals, readMix } from "./service";

/** A board's proposals: read again on a change heard live, and when others write (`TTL.SHARED`). */
export function proposalsQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: proposalsKeys.board(organizationId, boardId),
    queryFn: ({ signal }) =>
      listProposals(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
    refetchInterval: ADDRESS_REFRESH_MS,
  });
}

/** A place's proposals mixed as asked: its pages' addresses are read again before they end. */
export function mixQuery(
  organizationId: string,
  boardId: string,
  query: QueryOf<"GET /api/v1/boards/{id}/mix">,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: proposalsKeys.mix(organizationId, boardId, query),
    queryFn: ({ signal }) =>
      readMix(boardId, query, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
    refetchInterval: ADDRESS_REFRESH_MS,
  });
}

/** The links a board's clients open, for who may share it. */
export function proposalLinksQuery(
  organizationId: string,
  boardId: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: proposalsKeys.links(organizationId, boardId),
    queryFn: ({ signal }) =>
      listProposalLinks(boardId, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
