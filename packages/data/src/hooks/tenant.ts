import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";

/** Reads the `[module, { organizationId }, …]` shape every tenant key has. */
export function organizationOf(queryKey: QueryKey): string | null {
  const scope = queryKey[1];
  if (typeof scope !== "object" || scope === null || !("organizationId" in scope)) return null;
  const { organizationId } = scope as { organizationId: unknown };
  return typeof organizationId === "string" ? organizationId : null;
}

/** `keepPreviousData` within one organization only, so a switch shows loading rather than the previous rows. */
export function keepPreviousDataWithin(organizationId: string | null) {
  return <T>(previous: T | undefined, previousQuery?: Pick<Query, "queryKey">) =>
    previousQuery && organizationOf(previousQuery.queryKey) === organizationId
      ? previous
      : undefined;
}

/** Does not refetch now: no screen shows that organization, and no stream follows it any more. */
export function markOrganizationStale(queryClient: QueryClient, organizationId: string): void {
  void queryClient.invalidateQueries({
    predicate: (query) => organizationOf(query.queryKey) === organizationId,
    refetchType: "none",
  });
}
