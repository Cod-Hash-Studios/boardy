"use client";

import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { useOrganizationId } from "../users/hooks";
import { organizationsKeys } from "./keys";
import { organizationSettingsQuery } from "./queries";
import { removeOrganizationLogo, renameOrganization, setOrganizationLogo } from "./service";

export function useOrganizationSettings() {
  const organizationId = useOrganizationId();
  return useRead({
    ...organizationSettingsQuery(organizationId ?? ""),
    enabled: !!organizationId,
  });
}

/** Better Auth's reads show the name too, so the whole root is read again. */
export function useRenameOrganization() {
  return useModuleWrite({
    mutationFn: ({ name, revision }: { name: string; revision: number }, { organization }) =>
      renameOrganization(name, { revision, organization }),
    stale: () => staleAfterWrite(organizationsKeys.all),
  });
}

/** Better Auth's list shows each organization's logo, so the whole root is read again. */
export function useSetOrganizationLogo() {
  return useModuleWrite({
    mutationFn: ({ picture, revision }: { picture: Blob; revision: number }, { organization }) =>
      setOrganizationLogo(picture, { revision, organization }),
    stale: () => staleAfterWrite(organizationsKeys.all),
  });
}

export function useRemoveOrganizationLogo() {
  return useModuleWrite({
    mutationFn: ({ revision }: { revision: number }, { organization }) =>
      removeOrganizationLogo({ revision, organization }),
    stale: () => staleAfterWrite(organizationsKeys.all),
  });
}
