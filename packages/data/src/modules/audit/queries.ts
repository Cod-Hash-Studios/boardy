import { infiniteQueryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { auditKeys } from "./keys";
import { listAudit } from "./service";

/** Used verbatim by the server prefetch and the hook so both land on one key. No `"use client"`: a Server Component imports it. */
export const AUDIT_PAGE_SIZE = 20;

export function auditListInput() {
  return { limit: AUDIT_PAGE_SIZE };
}

export function auditListQuery(
  organizationId: string,
  input: ReturnType<typeof auditListInput>,
  options: ApiRequestOptions = {},
) {
  return infiniteQueryOptions({
    queryKey: auditKeys.list(organizationId, input),
    queryFn: ({ pageParam, signal }) =>
      listAudit(
        { ...input, cursor: pageParam },
        { ...options, signal, organization: organizationId },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: TTL.SHARED,
  });
}
