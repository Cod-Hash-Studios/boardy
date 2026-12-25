import { archiveSubscribersHook } from "../archives";
import { proposalsHook } from "../screens";
import { bytesOfProposals, deleteProposalsWithout } from "./queries";
import { clientPage, mixPage, proposalPage } from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`). */
export function fillProposalsHooks(): void {
  proposalsHook.set({ page: proposalPage, mix: mixPage, clientPage, bytes: bytesOfProposals });
  // After `screens`' own, which deletes what a page, a zone or a section held.
  archiveSubscribersHook.set([
    ...archiveSubscribersHook.get(),
    {
      kinds: ["page", "zone", "section", "screen"],
      purged: (grant, entry, _how, tx) => deleteProposalsWithout(grant, entry.subjectId, tx),
    },
  ]);
}
