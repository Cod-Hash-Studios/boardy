import { deleteSharesOn, targetsHook } from "../access";
import { archivableHook, archiveSubscribersHook } from "../archives";
import { projectHolder } from "./queries";
import { ARCHIVABLE_PROJECT, projectNames, projectTarget } from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`), after the stubs it replaces. */
export function fillProjectsHooks(): void {
  const targets = targetsHook.get();
  targetsHook.set({
    ...targets,
    project: projectTarget,
    holders: { ...targets.holders, project: projectHolder },
    names: { ...targets.names, project: projectNames },
  });
  archivableHook.set({ ...archivableHook.get(), project: ARCHIVABLE_PROJECT });
  archiveSubscribersHook.set([
    ...archiveSubscribersHook.get(),
    {
      kinds: ["project"],
      purged: (grant, entry, _how, tx) =>
        deleteSharesOn(grant, { kind: "project", id: entry.subjectId }, tx),
    },
  ]);
}
