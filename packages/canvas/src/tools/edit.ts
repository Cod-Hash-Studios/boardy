import { type BoardItem, isLine } from "../model/board-item";
import { changedFields, withFieldsOf } from "../model/diff";
import type { Editor } from "./editor";

/**
 * Items a gesture changes, each time from what they were when it began. It writes the fields it
 * changes and no other. Once someone else changes one of those, or removes the item, the item
 * leaves the gesture: theirs stays.
 */
export class Edit {
  readonly #editor: Editor;
  readonly #held = new Map<string, Hand>();

  constructor(editor: Editor, ids: Iterable<string>) {
    this.#editor = editor;
    for (const item of editor.board.items(ids)) {
      this.#held.set(item.id, { start: item, wrote: item, last: item, fields: new Set() });
    }
  }

  /** `make` answers what an item is now, from what it was at the beginning. */
  write(make: (start: BoardItem) => BoardItem): void {
    const { store } = this.#editor;
    const next: BoardItem[] = [];
    for (const [id, hand] of this.#held) {
      const { start, wrote, last, fields } = hand;
      const now = store.get(id);
      const wanted = make(start);
      for (const field of changedFields(start, wanted)) fields.add(field);
      // Its points are told from its start, which what follows a change may have moved meanwhile.
      if (isLine(start) && isLine(wanted) && start.points !== wanted.points) {
        for (const field of ["x", "y", "w", "h"] as const) fields.add(field);
      }
      if (!now || (now !== last && [...fields].some((field) => now[field] !== last[field]))) {
        this.#held.delete(id);
        continue;
      }
      hand.wrote = now === wrote ? wanted : null;
      next.push(hand.wrote ?? withFieldsOf(now, wanted, fields));
    }
    this.#editor.write(next);
    for (const hand of this.#held.values()) {
      hand.last = store.get(hand.start.id) ?? hand.last;
    }
  }
}

interface Hand {
  readonly start: BoardItem;
  /** What it last wrote, whole; null once anyone or anything else had a part in the item. */
  wrote: BoardItem | null;
  /** As this gesture last left it, its followers' part included. */
  last: BoardItem;
  /** All it ever changed, those now back to what they were too. */
  readonly fields: Set<keyof BoardItem>;
}
