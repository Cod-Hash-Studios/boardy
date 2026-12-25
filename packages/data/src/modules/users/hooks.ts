"use client";

import { useContext } from "react";
import { useRead } from "../../hooks/read";
import { ShownOrganization } from "../../hooks/shown-organization";
import { useModuleWrite } from "../../hooks/write";
import { usersKeys } from "./keys";
import { meQuery } from "./queries";
import { renameMe } from "./service";

export function useMe(opts: { enabled?: boolean } = {}) {
  return useRead({ ...meQuery(), enabled: opts.enabled ?? true });
}

/**
 * The organization the surface shows (`ShownOrganization`), which every read is keyed on and names to
 * the API; out of the app's pages, the one the session holds. `null` until it is known, so queries
 * keyed on it must stay disabled until then.
 */
export function useOrganizationId(): string | null {
  const shown = useContext(ShownOrganization);
  const { data } = useMe();
  return shown === undefined ? (data?.activeOrganizationId ?? null) : shown;
}

export function useRenameMe() {
  return useModuleWrite({
    mutationFn: ({ name, revision }: { name: string; revision: number }) =>
      renameMe(name, { revision }),
    stale: () => [usersKeys.profile()],
  });
}
