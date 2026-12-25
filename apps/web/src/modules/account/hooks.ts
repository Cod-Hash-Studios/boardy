"use client";

import { useModuleWrite } from "@app/data/hooks/write";
import { usersKeys } from "@app/data/modules/users/keys";
import type { Locale } from "@app/types";
import { changeEmail, requestAccountDeletion, updateUser } from "@/lib/auth/client";
import { unwrap } from "@/lib/auth/errors";

/** The account's writes, owned by Better Auth. */

/** The language of the person's emails. The name goes through `useRenameMe()`, which carries a revision. */
export function useUpdateLocale() {
  return useModuleWrite({
    mutationFn: async (locale: Locale) => unwrap(await updateUser({ locale })),
    stale: () => [usersKeys.profile()],
  });
}

/** Nothing in the cache changes until the person follows the emailed links. */
export function useChangeEmail() {
  return useModuleWrite({
    mutationFn: async (input: { newEmail: string; callbackURL: string }) =>
      unwrap(await changeEmail(input)),
    stale: () => [],
  });
}

/** Only sends the confirmation email. The account goes when its link is opened. */
export function useRequestAccountDeletion() {
  return useModuleWrite({
    mutationFn: async (callbackURL: string) => unwrap(await requestAccountDeletion(callbackURL)),
    stale: () => [],
  });
}
