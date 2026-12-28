import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import type { StartReference } from "@app/types/modules/start/dto";

/** Enough to look through; more would only weigh. */
const WALL = 40;

/**
 * The start's wall (STA-26): the nearest to the words, then others until it is full, and whatever is
 * attached already, chosen on the home from the whole library.
 */
export function wallOf(
  near: readonly LibraryCardDTO[],
  all: readonly LibraryCardDTO[],
  references: readonly StartReference[],
): LibraryCardDTO[] {
  const wall = new Map(near.slice(0, WALL).map((card) => [card.id, card]));
  const attached = new Set(
    references.flatMap((one) => (one.kind === "library" ? [one.picture] : [])),
  );
  for (const card of all)
    if (attached.has(card.id) || wall.size < WALL) wall.set(card.id, wall.get(card.id) ?? card);
  return [...wall.values()];
}
