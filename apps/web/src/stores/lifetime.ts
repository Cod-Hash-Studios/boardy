import { useAiDisclosure } from "./ai-disclosure";
import { useBoardPreferences } from "./board-preferences";
import { useBoardView } from "./board-view";
import { useDesktopApp } from "./desktop-app";
import { useFullOrganization } from "./full-organization";
import { useHomeDraft } from "./home-draft";
import { useListPreferences } from "./list-preferences";
import { useWelcome } from "./welcome";

/**
 * `"session"` resets at sign-out, so one account's state does not greet the next on a shared machine.
 * `"account"` survives sign-out and resets when the account is deleted.
 */
export type StoreLifetime = "session" | "account";

interface ResettableStore {
  getState: () => { reset: () => void };
  /** Absent when not persisted, or when zustand could not read the storage. */
  persist?: { rehydrate: () => Promise<void> | void; getOptions: () => { name?: string } };
}

export interface ClientStore {
  lifetime: StoreLifetime;
  store: ResettableStore;
}

/**
 * Every Zustand store, which sign-out resets and `StoreHydration` rehydrates.
 * `apps/web/tests/stores.test.ts` refuses a store of this directory missing here.
 */
export const STORES: readonly ClientStore[] = [
  { lifetime: "session", store: useListPreferences },
  { lifetime: "session", store: useBoardView },
  { lifetime: "session", store: useBoardPreferences },
  { lifetime: "session", store: useFullOrganization },
  { lifetime: "session", store: useHomeDraft },
  { lifetime: "account", store: useAiDisclosure },
  { lifetime: "account", store: useWelcome },
  { lifetime: "account", store: useDesktopApp },
];

/** `"account"` resets every store, `"session"` only the session ones. */
export function resetStores(ended: StoreLifetime, stores: readonly ClientStore[] = STORES): void {
  for (const { lifetime, store } of stores)
    if (ended === "account" || lifetime === "session") store.getState().reset();
}
