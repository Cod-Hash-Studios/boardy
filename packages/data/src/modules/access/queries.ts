import type { TargetKind } from "@app/types/modules/access/enums";
import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { accessKeys } from "./keys";
import { getLapsedInvitation, getOnboarding, listShares } from "./service";

/** The link followed picks what the page names, so it is part of the key. */
export function onboardingQuery(invitationId?: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: [...accessKeys.onboarding(), invitationId ?? null],
    queryFn: ({ signal }) => getOnboarding(invitationId, { ...options, signal }),
    staleTime: TTL.PRIVATE,
  });
}

export function lapsedInvitationQuery(id: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: accessKeys.lapsed(id),
    queryFn: ({ signal }) => getLapsedInvitation(id, { ...options, signal }),
    staleTime: TTL.PRIVATE,
  });
}

export function sharesQuery(
  organizationId: string,
  kind: TargetKind,
  id: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: accessKeys.sharesOf(organizationId, kind, id),
    queryFn: ({ signal }) =>
      listShares(kind, id, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
