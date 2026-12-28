import type { LibraryCardDTO } from "@app/types/modules/library/dto";

type Known = Pick<LibraryCardDTO, "id" | "site" | "kinds" | "types" | "device" | "style">;

const shared = (one: readonly string[], other: readonly string[]) =>
  one.filter((word) => other.includes(word)).length;

/** The references most like one: made for the same thing, with the same look, never of its own site. */
export function near<T extends Known>(card: Known, among: readonly T[], most: number): T[] {
  return among
    .filter(({ id, site }) => id !== card.id && site !== card.site)
    .map((one) => ({
      one,
      likeness:
        2 * shared(card.types, one.types) +
        1.5 * shared(card.style, one.style) +
        shared(card.kinds, one.kinds) +
        // In one row, a phone's screen among pages would be a sliver.
        (one.device === card.device ? 100 : 0),
    }))
    .toSorted((a, b) => b.likeness - a.likeness)
    .slice(0, most)
    .map(({ one }) => one);
}
