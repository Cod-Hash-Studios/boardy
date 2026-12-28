"use client";

import { useModuleWrite } from "@app/data/hooks/write";
import { changeEmail, requestAccountDeletion } from "@/lib/auth/client";
import { unwrap } from "@/lib/auth/errors";

/** The account's writes, owned by Better Auth. */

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
