import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { organizationsKeys } from "./keys";
import { getOrganization } from "./service";

/**
 * Better Auth owns this data and each side reads it through its own client, so the fetcher is passed in.
 * The key is declared once here, since a prefetch on another key is a silently wasted round trip.
 */

type Fetcher<T> = () => Promise<T>;

export function activeOrganizationQuery<T>(organizationId: string, queryFn: Fetcher<T>) {
  return queryOptions({
    queryKey: organizationsKeys.active(organizationId),
    queryFn,
    staleTime: TTL.SHARED,
  });
}

export function organizationsQuery<T>(queryFn: Fetcher<T>) {
  return queryOptions({
    queryKey: organizationsKeys.list(),
    queryFn,
    // Memberships change on the caller's own action.
    staleTime: TTL.PRIVATE,
  });
}

export function invitationQuery<T>(id: string, queryFn: Fetcher<T>) {
  return queryOptions({
    queryKey: organizationsKeys.invitation(id),
    queryFn,
    staleTime: TTL.SHARED,
  });
}

export function receivedInvitationsQuery<T>(queryFn: Fetcher<T>) {
  return queryOptions({
    queryKey: organizationsKeys.received(),
    queryFn,
    // Another organization may invite the person at any moment, which only a read finds.
    staleTime: TTL.SHARED,
  });
}

/** From our API rather than Better Auth, for the revision a rename sends. */
export function organizationSettingsQuery(organizationId: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: organizationsKeys.settings(organizationId),
    queryFn: ({ signal }) => getOrganization({ ...options, signal, organization: organizationId }),
    // Another owner or admin may rename it.
    staleTime: TTL.SHARED,
  });
}
