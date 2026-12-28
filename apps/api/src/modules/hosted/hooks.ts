import { accountErasedHook } from "../auth";
import { eraseWithAccount } from "./erasure";

/** Called by `registerModuleHooks()` (`src/hooks.ts`). */
export function fillHostedHooks(): void {
  accountErasedHook.set(eraseWithAccount);
}
