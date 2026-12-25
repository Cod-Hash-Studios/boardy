import { folderChangedHook } from "../boards";
import { realtimeAudienceHook } from "../realtime";
import { audienceOf, tellFolders } from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`), after the stubs it replaces. */
export function fillLiveHooks(): void {
  realtimeAudienceHook.set(audienceOf);
  folderChangedHook.set(tellFolders);
}
