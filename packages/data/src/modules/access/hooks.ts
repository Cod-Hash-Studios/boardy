"use client";

import type { TargetKind } from "@app/types/modules/access/enums";
import type {
  CreateShareInput,
  EditRequestInput,
  FinishOnboardingInput,
  UpdateShareInput,
} from "@app/types/modules/access/inputs";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { projectKeys } from "../projects/keys";
import { useOrganizationId } from "../users/hooks";
import { usersKeys } from "../users/keys";
import { accessKeys } from "./keys";
import { lapsedInvitationQuery, onboardingQuery, sharesQuery } from "./queries";
import { askToEdit, createShare, finishOnboarding, updateShare, withdrawShare } from "./service";

export function useOnboarding(invitationId?: string) {
  return useRead(onboardingQuery(invitationId));
}

/** Read once the invitation's own link was refused: did it run out (14/12/2026)? */
export function useLapsedInvitation(id: string, enabled: boolean) {
  return useRead({ ...lapsedInvitationQuery(id), enabled });
}

/** Its answer is where to go next; the profile changes with it (a name, an active organization). */
export function useFinishOnboarding() {
  return useModuleWrite({
    mutationFn: (input: FinishOnboardingInput) => finishOnboarding(input),
    stale: () => [usersKeys.profile(), accessKeys.landing(), accessKeys.onboarding()],
  });
}

/** Who has access to a project or a board (SHR-07). */
export function useShares(kind: TargetKind, id: string, opts: { enabled?: boolean } = {}) {
  const organizationId = useOrganizationId();
  return useRead({
    ...sharesQuery(organizationId ?? "", kind, id),
    enabled: (opts.enabled ?? true) && !!organizationId,
  });
}

/** A share changes who a project counts, and what a guest's home lists. */
const sharesStale = () => staleAfterWrite(accessKeys.all, projectKeys.all);

export function useCreateShare() {
  return useModuleWrite({
    mutationFn: (input: CreateShareInput, { organization }) => createShare(input, { organization }),
    stale: sharesStale,
  });
}

export function useUpdateShare() {
  return useModuleWrite({
    mutationFn: (
      { id, input, revision }: { id: string; input: UpdateShareInput; revision: number },
      { organization },
    ) => updateShare(id, input, { revision, organization }),
    stale: sharesStale,
  });
}

export function useWithdrawShare() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => withdrawShare(id, { organization }),
    stale: sharesStale,
  });
}

/**
 * SHR-10 to SHR-13: the reader of a public link, signed in, asks to change its board; its answer says
 * whether it opens, what waits for their address, or that the request went. It changes nothing read.
 */
export function useAskToEdit() {
  return useModuleWrite({
    mutationFn: (input: EditRequestInput) => askToEdit(input),
    stale: () => [],
  });
}
