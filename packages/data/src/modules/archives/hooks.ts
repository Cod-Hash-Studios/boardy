"use client";

import { staleAfterWrite } from "../../hooks/keys";
import { usePagedRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { useOrganizationId } from "../users/hooks";
import { archivesKeys } from "./keys";
import { archivesListQuery } from "./queries";
import { purgeArchived, restoreArchived } from "./service";

/** The caller gates `enabled` on `readArchives`, or a viewer gets the 403 as a toast. */
export function useArchives(opts: { enabled?: boolean } = {}) {
  const organizationId = useOrganizationId();
  return usePagedRead({
    ...archivesListQuery(organizationId ?? ""),
    enabled: (opts.enabled ?? true) && !!organizationId,
  });
}

export function useRestoreArchived() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => restoreArchived(id, { organization }),
    stale: () => staleAfterWrite(archivesKeys.all),
  });
}

export function usePurgeArchived() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => purgeArchived(id, { organization }),
    stale: () => staleAfterWrite(archivesKeys.all),
  });
}
