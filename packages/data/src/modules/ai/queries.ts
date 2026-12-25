import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { aiKeys } from "./keys";
import { getAiAcceptance } from "./service";

/** No `"use client"`: a Server Component imports this. */
export function aiAcceptanceQuery(organizationId: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: aiKeys.acceptance(organizationId),
    queryFn: ({ signal }) => getAiAcceptance({ ...options, signal, organization: organizationId }),
    // Every decision anyone makes moves it.
    staleTime: TTL.SHARED,
  });
}
