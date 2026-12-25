import { notificationCopyHook } from "../notifications";
import { broadcastCopies } from "./service";

/** Called by `registerModuleHooks()` (`src/hooks.ts`). */
export function fillBroadcastsHooks(): void {
  notificationCopyHook.set(broadcastCopies);
}
