"use client";

import type { BodyOf, QueryOf } from "@app/types";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { keepPreviousDataWithin } from "../../hooks/tenant";
import { useModuleWrite } from "../../hooks/write";
import { boardKeys } from "../boards/keys";
import { designKeys } from "../design/keys";
import { screenKeys } from "../screens/keys";
import { useOrganizationId } from "../users/hooks";
import { proposalsKeys } from "./keys";
import { mixQuery, proposalLinksQuery, proposalsQuery } from "./queries";
import {
  createMix,
  createProposalLink,
  decideProposal,
  revokeProposalLink,
  sendOpinion,
} from "./service";

export function useProposals(boardId: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...proposalsQuery(organizationId ?? "", boardId),
    enabled: !!organizationId,
  });
}

/** The mix shown while another is asked stays until it is there, so each press changes the page once. */
export function useMix(boardId: string, query: QueryOf<"GET /api/v1/boards/{id}/mix">) {
  const organizationId = useOrganizationId();
  return useRead({
    ...mixQuery(organizationId ?? "", boardId, query),
    enabled: !!organizationId,
    placeholderData: keepPreviousDataWithin(organizationId),
  });
}

export function useCreateMix() {
  return useModuleWrite({
    mutationFn: (
      { boardId, input }: { boardId: string; input: BodyOf<"POST /api/v1/boards/{id}/mixes"> },
      { key, organization },
    ) => createMix(boardId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(proposalsKeys.all),
  });
}

/** One kept, or kept no more, writes its screens: the board and its files are read again with it. */
export function useDecideProposal() {
  return useModuleWrite({
    mutationFn: (
      {
        id,
        revision,
        input,
      }: { id: string; revision: number; input: BodyOf<"PUT /api/v1/proposals/{id}/decision"> },
      { organization },
    ) => decideProposal(id, input, { revision, organization }),
    stale: () => staleAfterWrite(proposalsKeys.all, boardKeys.all, screenKeys.all, designKeys.all),
  });
}

export function useProposalLinks(boardId: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...proposalLinksQuery(organizationId ?? "", boardId),
    enabled: !!organizationId,
  });
}

export function useCreateProposalLink() {
  return useModuleWrite({
    mutationFn: (
      {
        boardId,
        input,
      }: { boardId: string; input: BodyOf<"POST /api/v1/boards/{id}/proposal-links"> },
      { key, organization },
    ) => createProposalLink(boardId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(proposalsKeys.all),
    // Its answer holds the link's token, shown once.
    secret: true,
  });
}

export function useRevokeProposalLink() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => revokeProposalLink(id, { organization }),
    stale: () => staleAfterWrite(proposalsKeys.all),
  });
}

/** A client's opinion: signed out, they hold nothing of the cache. */
export function useSendOpinion() {
  return useModuleWrite({
    mutationFn: (input: BodyOf<"POST /api/v1/public/proposals/opinions">) => sendOpinion(input),
    stale: () => [],
  });
}
