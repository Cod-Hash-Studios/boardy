"use client";

import type { DeliverInput } from "@app/types/modules/versions/inputs";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { designKeys } from "../design/keys";
import { useOrganizationId } from "../users/hooks";
import { versionsKeys } from "./keys";
import { screenVersionsQuery, versionPlayQuery, versionQuery, versionsQuery } from "./queries";
import { deliverBoard, nameVersion, restoreVersion } from "./service";
import { restored } from "./stale";

/** A board's history, read once its panel opens. */
export function useVersions(boardId: string, enabled = true) {
  const organizationId = useOrganizationId();
  return useRead({
    ...versionsQuery(organizationId ?? "", boardId),
    enabled: enabled && !!organizationId,
  });
}

/** The version looked at, its page as it was; nothing read while none is chosen. */
export function useVersion(boardId: string, id: string | null, pageId: string | null) {
  const organizationId = useOrganizationId();
  return useRead({
    ...versionQuery(organizationId ?? "", boardId, id ?? "", pageId),
    enabled: !!organizationId && !!id,
  });
}

/** A version's page as it is played (HIS-09); nothing read while the board of now is. */
export function useVersionPlay(boardId: string, id: string | null, pageId: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...versionPlayQuery(organizationId ?? "", boardId, id ?? "", pageId),
    enabled: !!organizationId && !!id,
  });
}

/** One screen through its board's versions (HIS-09), read once they are asked for. */
export function useScreenVersions(boardId: string, screenId: string, enabled = true) {
  const organizationId = useOrganizationId();
  return useRead({
    ...screenVersionsQuery(organizationId ?? "", boardId, screenId),
    enabled: enabled && !!organizationId,
  });
}

export function useNameVersion() {
  return useModuleWrite({
    mutationFn: ({ boardId, name }: { boardId: string; name: string }, { key, organization }) =>
      nameVersion(boardId, name, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(versionsKeys.all),
  });
}

/** What changed since is told by `design`: read again with the history. */
export function useDeliver(boardId: string) {
  return useModuleWrite({
    mutationFn: (input: DeliverInput, { key, organization }) =>
      deliverBoard(boardId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(versionsKeys.all, designKeys.all),
  });
}

export function useRestoreVersion() {
  return useModuleWrite({
    mutationFn: (id: string, { key, organization }) =>
      restoreVersion(id, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(...restored.map((keys) => keys.all)),
  });
}
