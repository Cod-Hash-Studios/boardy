"use client";

import { usePagedRead } from "../../hooks/read";
import { useOrganizationId } from "../users/hooks";
import { auditListInput, auditListQuery } from "./queries";

/** The caller must gate `enabled` on the role, or a plain member gets an error toast from the 403. */
export function useAuditLog(opts: { enabled?: boolean } = {}) {
  const organizationId = useOrganizationId();
  return usePagedRead({
    ...auditListQuery(organizationId ?? "", auditListInput()),
    enabled: (opts.enabled ?? true) && !!organizationId,
  });
}
