import { deleteSharesOn, targetsHook } from "../access";
import { archivableHook, archiveSubscribersHook, purgeEntriesWithin } from "../archives";
import { projectBoardsHook } from "../projects";
import { boardOfPublicToken } from "./public-link";
import { boardHolder, deleteBoardsOfProject } from "./queries";
import {
  ARCHIVABLE_BOARD,
  ARCHIVABLE_NODE,
  ARCHIVABLE_PAGE,
  boardNames,
  boardTarget,
  projectBoards,
} from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`), after the stubs it replaces. */
export function fillBoardsHooks(): void {
  const targets = targetsHook.get();
  targetsHook.set({
    ...targets,
    board: boardTarget,
    holders: { ...targets.holders, board: boardHolder },
    names: { ...targets.names, board: boardNames },
    byPublicLink: boardOfPublicToken,
  });
  projectBoardsHook.set(projectBoards);
  archivableHook.set({
    ...archivableHook.get(),
    board: ARCHIVABLE_BOARD,
    page: ARCHIVABLE_PAGE,
    zone: ARCHIVABLE_NODE,
    section: ARCHIVABLE_NODE,
  });
  archiveSubscribersHook.set([
    ...archiveSubscribersHook.get(),
    // A project purged takes its boards, their pages and nodes (their keys cascade), and the
    // entries they wait under in the archives, which could only answer gone.
    {
      kinds: ["project"],
      purged: async (grant, entry, _how, tx) => {
        await purgeEntriesWithin(grant, { key: "projectId", id: entry.subjectId }, tx);
        await deleteBoardsOfProject(grant, entry.subjectId, tx);
      },
    },
    // A board purged takes its shares and its pages' and nodes' entries; its rows go with its own.
    {
      kinds: ["board"],
      purged: async (grant, entry, _how, tx) => {
        await purgeEntriesWithin(grant, { key: "boardId", id: entry.subjectId }, tx);
        await deleteSharesOn(grant, { kind: "board", id: entry.subjectId }, tx);
      },
    },
    // A page purged takes its zones' and sections' entries.
    {
      kinds: ["page"],
      purged: (grant, entry, _how, tx) =>
        purgeEntriesWithin(grant, { key: "pageId", id: entry.subjectId }, tx),
    },
  ]);
}
