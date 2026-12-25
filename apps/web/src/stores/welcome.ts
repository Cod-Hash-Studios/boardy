"use client";

import { create } from "zustand";
import { persist, unstable_ssrSafe } from "zustand/middleware";

/**
 * Whether the welcome is owed on this browser (ONB-09), kept here and saved nowhere: owed once the
 * onboarding is finished, or asked again from the preferences, until the person went through it or
 * put it off. Nothing shows until the storage is read (`ready`), or a welcome already seen would
 * flash at a load.
 */
interface WelcomeState {
  due: boolean;
  ready: boolean;
  /** The welcome is owed: the app shows it at its next page. */
  invite: () => void;
  /** Gone through, or put off: it is owed no more. */
  settle: () => void;
  reset: () => void;
}

export const useWelcome = create<WelcomeState>()(
  persist(
    unstable_ssrSafe((set) => ({
      due: false,
      ready: false,
      invite: () => set({ due: true }),
      settle: () => set({ due: false }),
      reset: () => set({ due: false }),
    })),
    {
      name: "welcome",
      partialize: (state) => ({ due: state.due }),
      onRehydrateStorage: () => () => useWelcome.setState({ ready: true }),
      skipHydration: true,
    },
  ),
);
