"use client";

import { create } from "zustand";
import { persist, unstable_ssrSafe } from "zustand/middleware";

/**
 * The look the next object drawn takes: the last one chosen in the properties panel. Its fields are
 * the board's `DrawingStyle`, written here again since a store imports no module.
 */
export interface DrawingChoices {
  /** A line's and a text's colour; `null` for the board's ink. */
  color: string | null;
  /** What fills a shape; `null` for nothing. */
  fill: string | null;
  /** A width chosen, in the page's units, kept wherever the next line is drawn; `auto` suits the zoom. */
  width: number | "auto";
  dash: "solid" | "dashed" | "dotted";
  round: boolean;
  head: "arrow" | "none";
  tail: "arrow" | "none";
  route: "straight" | "curve" | "elbow";
  font: "plain" | "hand" | "code";
  size: 16 | 20 | 28 | 36;
}

/**
 * What a board draws with until a person chooses otherwise: a width that suits the zoom, rounded
 * corners, the board's ink, its texts in the hand-drawn face.
 */
export const DRAWING_CHOICES: DrawingChoices = {
  color: null,
  fill: null,
  width: "auto",
  dash: "solid",
  round: true,
  head: "arrow",
  tail: "none",
  route: "straight",
  font: "hand",
  size: 20,
};

/** What a canvas is drawn on. */
export type BoardGround = "plain" | "dots" | "grid";

/**
 * How a person looks at a board and draws on it, on every board: its ground, the others' cursors,
 * the loops that play on it, and the look last chosen for what they draw. A way of working, not the board's content, so it is
 * kept in this browser and saved nowhere (`list-preferences.ts` says how such a store is built and
 * rehydrated).
 */
interface BoardPreferencesState {
  /** What the canvas is drawn on: nothing, dots, or the grid, which also snaps a drag and a draw. */
  ground: BoardGround;
  /** The others' cursors shown; mine is sent either way. */
  cursors: boolean;
  /** The animated screens' loops played on the board (BRD-62). */
  loops: boolean;
  /** The view goes to what an agent writes while the person is at nothing (BRD-74). */
  agents: boolean;
  /** The layers left open over the board (BRD-55). */
  layers: boolean;
  /** The list of screens left open beside the prototype (PRO-20). */
  screens: boolean;
  /** How wide its person made the prototype beside the board (PRO-27), in pixels, by what it is drawn for. */
  beside: Readonly<Record<"phone" | "computer", number | null>>;
  /** The look the next object drawn takes. */
  drawing: DrawingChoices;
  setGround: (value: BoardGround) => void;
  setCursors: (value: boolean) => void;
  setLoops: (value: boolean) => void;
  setAgents: (value: boolean) => void;
  setLayers: (value: boolean) => void;
  setScreens: (value: boolean) => void;
  setBeside: (kind: "phone" | "computer", value: number) => void;
  setDrawing: (choices: Partial<DrawingChoices>) => void;
  reset: () => void;
}

/**
 * The prototype's width beside its board: what suits a hand's screen and a computer's until its person
 * sets it, the least it is, and what it leaves the board.
 */
export const BESIDE = {
  usual: { phone: "548px", computer: "max(720px, 54vw)" },
  least: 360,
  board: 580,
} as const;
const UNSET = { phone: null, computer: null } as const;

export const useBoardPreferences = create<BoardPreferencesState>()(
  persist(
    unstable_ssrSafe((set) => ({
      ground: "plain",
      cursors: true,
      loops: true,
      agents: true,
      layers: false,
      screens: true,
      beside: UNSET,
      drawing: DRAWING_CHOICES,
      setGround: (value) => set({ ground: value }),
      setCursors: (value) => set({ cursors: value }),
      setLoops: (value) => set({ loops: value }),
      setAgents: (value) => set({ agents: value }),
      setLayers: (value) => set({ layers: value }),
      setScreens: (value) => set({ screens: value }),
      setBeside: (kind, value) => set((state) => ({ beside: { ...state.beside, [kind]: value } })),
      setDrawing: (choices) => set((state) => ({ drawing: { ...state.drawing, ...choices } })),
      reset: () =>
        set({
          ground: "plain",
          cursors: true,
          loops: true,
          agents: true,
          layers: false,
          screens: true,
          beside: UNSET,
          drawing: DRAWING_CHOICES,
        }),
    })),
    {
      name: "board-preferences",
      // 1: a width is the page's own, or `auto` (the weights kept before, 1, 2 and 4, were the
      // view's); the grid, on or off, is one of the three grounds. 2: the default face became the
      // hand-drawn one (2026-12-11), so a plain one kept, the old default, is taken as unchosen.
      // 3: rounded corners by default (2026-12-11); a sharp one kept, the old default, is taken as
      // unchosen. 4: one width for each kind of screen; the one kept before suited neither.
      version: 4,
      migrate: (kept, version): Partial<BoardPreferencesState> => {
        const saved = (kept ?? {}) as Partial<BoardPreferencesState> & { grid?: boolean };
        if (version === 3) {
          const { beside: _, ...rest } = saved;
          return rest;
        }
        const drawing = { ...DRAWING_CHOICES, ...saved.drawing };
        if (drawing.font === "plain") drawing.font = DRAWING_CHOICES.font;
        if (version < 3) drawing.round = DRAWING_CHOICES.round;
        if (version < 1) {
          return {
            ground: saved.grid ? "grid" : "plain",
            cursors: saved.cursors ?? true,
            drawing: { ...drawing, width: "auto" },
          };
        }
        return { ground: saved.ground ?? "plain", cursors: saved.cursors ?? true, drawing };
      },
      partialize: (state) => ({
        ground: state.ground,
        cursors: state.cursors,
        loops: state.loops,
        agents: state.agents,
        layers: state.layers,
        screens: state.screens,
        beside: state.beside,
        drawing: state.drawing,
      }),
      // A value kept by a build that knew fewer choices keeps what it has, and takes the rest.
      merge: (kept, current) => {
        const saved = (kept ?? {}) as Partial<BoardPreferencesState>;
        return { ...current, ...saved, drawing: { ...current.drawing, ...saved.drawing } };
      },
      skipHydration: true,
    },
  ),
);
