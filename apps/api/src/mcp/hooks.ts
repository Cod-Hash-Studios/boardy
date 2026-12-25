import { drawerHook } from "../modules/screens";
import { drawFile } from "./drawing";

/** Called by `registerModuleHooks()` (`src/hooks.ts`). */
export function fillConnectorHooks(): void {
  drawerHook.set(drawFile);
}
