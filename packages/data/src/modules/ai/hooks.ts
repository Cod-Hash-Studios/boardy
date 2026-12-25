"use client";

import { useRead } from "../../hooks/read";
import { useOrganizationId } from "../users/hooks";
import { aiAcceptanceQuery } from "./queries";

/** Mount only for `may("manageAi", role)`, since the API answers 403 to anyone else. */
export function useAiAcceptance() {
  const organizationId = useOrganizationId();
  return useRead({ ...aiAcceptanceQuery(organizationId ?? ""), enabled: !!organizationId });
}
