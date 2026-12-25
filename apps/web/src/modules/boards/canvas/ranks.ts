import { isRestacked, pileOf } from "@app/canvas/frames/stack";
import type { BoardItem } from "@app/canvas/model/board-item";
import type { Diff } from "@app/canvas/model/diff";

/**
 * The board's pile, worked out again only when something it stands on changed, never for a move, and
 * then for that alone: the others keep their place in it, and are not drawn again.
 */
export class Ranks {
  #ranks: ReadonlyMap<string, number> = new Map();
  #isDue = true;

  heard({ added, updated, removed }: Diff<BoardItem>): void {
    if (
      added.size > 0 ||
      removed.size > 0 ||
      [...updated.values()].some(({ before, after }) => isRestacked(before, after))
    )
      this.#isDue = true;
  }

  read(items: Iterable<BoardItem>): ReadonlyMap<string, number> {
    if (this.#isDue) this.#ranks = pileOf(items, this.#ranks);
    this.#isDue = false;
    return this.#ranks;
  }
}
