import { archiveSubscribersHook } from "../archives";
import { boardWriteHook } from "../boards";
import { keepBeforeWrite, VERSIONS_ARCHIVE_SUBSCRIBER } from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`), after the default that keeps nothing. */
export function fillVersionsHooks(): void {
  boardWriteHook.set(keepBeforeWrite);
  archiveSubscribersHook.set([...archiveSubscribersHook.get(), VERSIONS_ARCHIVE_SUBSCRIBER]);
}
