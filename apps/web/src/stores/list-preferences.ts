"use client";

import { create } from "zustand";
import { persist, unstable_ssrSafe } from "zustand/middleware";

/**
 * The reference Zustand store. It holds a display preference only: what defines the view belongs in the URL.
 * `unstable_ssrSafe` makes a server-side `setState` throw, since the server shares one store across users.
 * `skipHydration` keeps the server off `localStorage`. `StoreHydration` rehydrates in the browser.
 * Its lifetime is declared in `./lifetime.ts`.
 */
/** One table's view: the columns it hides and the columns pinned to each side. */
export interface TableView {
  hidden: readonly string[];
  start: readonly string[];
  end: readonly string[];
}

export const NO_VIEW: TableView = { hidden: [], start: [], end: [] };

interface ListPreferencesState {
  compact: boolean;
  setCompact: (value: boolean) => void;
  /** Each table's columns, by the table's stable id (`DataTable`'s `id`). */
  tables: Readonly<Record<string, TableView>>;
  setTable: (id: string, view: TableView) => void;
  reset: () => void;
}

export const useListPreferences = create<ListPreferencesState>()(
  persist(
    unstable_ssrSafe((set) => ({
      compact: false,
      setCompact: (value) => set({ compact: value }),
      tables: {},
      setTable: (id, view) => set((state) => ({ tables: { ...state.tables, [id]: view } })),
      reset: () => set({ compact: false, tables: {} }),
    })),
    {
      name: "list-preferences",
      partialize: (state) => ({ compact: state.compact, tables: state.tables }),
      skipHydration: true,
    },
  ),
);
