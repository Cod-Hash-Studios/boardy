"use client";

import { create } from "zustand";
import { persist, unstable_ssrSafe } from "zustand/middleware";

/**
 * Whether this browser hands the product's pages to the desktop app (`docs/desktop.md`, "Links").
 * A browser cannot tell which apps the machine has: this one learns it as the person signs the app
 * in here, and keeps it for itself.
 */
interface DesktopAppState {
  /** `null` until the app was signed in from this browser; then the person's choice. */
  opens: boolean | null;
  /** The app was signed in from here. A choice already made stands. */
  found: () => void;
  setOpens: (value: boolean) => void;
  reset: () => void;
}

export const useDesktopApp = create<DesktopAppState>()(
  persist(
    unstable_ssrSafe((set) => ({
      opens: null,
      found: () => set((state) => ({ opens: state.opens ?? true })),
      setOpens: (value) => set({ opens: value }),
      reset: () => set({ opens: null }),
    })),
    {
      name: "desktop-app",
      partialize: (state) => ({ opens: state.opens }),
      skipHydration: true,
    },
  ),
);
