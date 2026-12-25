import { inkOn } from "@/lib/color";

/** The ink that reads on a node's own colour: the project logos' two, by the colour's lightness. */
export const OWN_INK = {
  light: "--color-project-mark",
  dark: "--color-avatar-foreground",
} as const;

interface Tinted {
  id: string;
  color?: string | null;
}

/** How strongly a zone and a section wear a colour of their own over their level's grey. */
export const WORN = { zone: 0.12, section: 0.16 } as const;

/** The token of the grey a zone or a section stands on, by its depth; past the fourth, the fourth. */
export const levelAt = (depth: number) => `--board-level-${Math.min(depth, 3) + 1}`;

/** What a name's pill wears over its grey, as a `style`: the colour a person gave the place (BRD-39). */
export function ownPillStyle(
  place: Tinted,
): { backgroundColor: string; color: string } | undefined {
  if (!place.color) return undefined;
  return { backgroundColor: place.color, color: `var(${OWN_INK[inkOn(place.color)]})` };
}
