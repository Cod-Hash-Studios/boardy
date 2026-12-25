import { folded } from "@app/utils/folded";
import type { BoardAct } from "./board-acts";

/** What the palette offers, and in which order (BRD-63): no React here. */

export interface PaletteEntry extends BoardAct {
  /** What tells it from another of the same name: a screen's page, a board's project. */
  hint?: string | undefined;
}

/**
 * The palette's groups, in their order. What the board holds already goes first: the last two are
 * read while the person types, and nothing already on screen moves as they arrive.
 */
const HERE = ["selection", "screens", "sections", "drawings", "pages", "acts"] as const;
const READ = ["elsewhere", "boards"] as const;
export type PaletteKind = (typeof HERE)[number] | (typeof READ)[number];

export interface PaletteGroup {
  kind: PaletteKind;
  items: readonly PaletteEntry[];
}

/** How many of a kind are offered before a word is typed; every act is. */
const AT_REST: Partial<Record<PaletteKind, number>> = {
  screens: 5,
  sections: 0,
  drawings: 0,
  pages: 5,
};
/** And of those found, past which a person types one more letter. */
const FOUND = 12;

/** How well a name answers what is typed: the lowest first, `null` for one that does not. */
function rankOf({ label, hint = "" }: PaletteEntry, typed: string): number | null {
  const name = folded(label);
  const words = typed.split(/\s+/);
  if (name === typed) return 0;
  if (name.startsWith(typed)) return 1;
  if (words.every((word) => name.split(/[^\p{L}\p{N}]+/u).some((one) => one.startsWith(word))))
    return 2;
  if (words.every((word) => name.includes(word))) return 3;
  const whole = `${name} ${folded(hint)}`;
  return words.every((word) => whole.includes(word)) ? 4 : null;
}

/** The groups shown for what is typed, each one's best answers first. */
export function paletteGroups(
  offered: Record<PaletteKind, readonly PaletteEntry[]>,
  typed: string,
): PaletteGroup[] {
  const words = folded(typed.trim());
  if (!words)
    return HERE.flatMap((kind) => {
      const items = offered[kind].slice(0, AT_REST[kind]);
      return items.length > 0 ? [{ kind, items }] : [];
    });
  const answers = (kind: PaletteKind) => {
    const ranked = offered[kind].flatMap((entry) => {
      const rank = rankOf(entry, words);
      return rank === null ? [] : [{ entry, rank }];
    });
    ranked.sort((a, b) => a.rank - b.rank);
    const [best] = ranked;
    if (!best) return [];
    return [{ kind, best: best.rank, items: ranked.slice(0, FOUND).map(({ entry }) => entry) }];
  };
  const here = HERE.flatMap(answers).sort((a, b) => a.best - b.best);
  return [...here, ...READ.flatMap(answers)].map(({ kind, items }) => ({ kind, items }));
}
