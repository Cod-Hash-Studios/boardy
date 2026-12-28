import { archiveSubscribersHook } from "../archives";
import { boardWriteHook } from "../boards";
import { versionFilesHook } from "../screens";
import { filesOfVersion } from "./played";
import { keepBeforeWrite, VERSIONS_ARCHIVE_SUBSCRIBER } from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`), after the default that keeps nothing. */
export function fillVersionsHooks(): void {
  boardWriteHook.set(keepBeforeWrite);
  versionFilesHook.set(filesOfVersion);
  archiveSubscribersHook.set([...archiveSubscribersHook.get(), VERSIONS_ARCHIVE_SUBSCRIBER]);
}
