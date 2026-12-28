import { archivableHook, archiveSubscribersHook } from "../archives";
import { boardFiguresHook, pageContentHook } from "../boards";
import {
  ARCHIVABLE_SCREEN,
  boardCovers,
  boardPreviews,
  boardScreens,
  PAGE_CONTENT,
  SCREENS_ARCHIVE_SUBSCRIBERS,
} from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`), after the stand-ins it replaces. */
export function fillScreensHooks(): void {
  pageContentHook.set(PAGE_CONTENT);
  boardFiguresHook.set({ screens: boardScreens, previews: boardPreviews, covers: boardCovers });
  archivableHook.set({ ...archivableHook.get(), screen: ARCHIVABLE_SCREEN });
  archiveSubscribersHook.set([...archiveSubscribersHook.get(), ...SCREENS_ARCHIVE_SUBSCRIBERS]);
}
