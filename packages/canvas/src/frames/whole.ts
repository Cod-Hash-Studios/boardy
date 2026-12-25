import type { BoardItem } from "../model/board-item";
import type { RecordStore } from "../model/record-store";

/**
 * Keeps the board a tree whatever two people do at once: each puts a section in the other's, or one
 * puts something in a section the other removes. The server passes over the change that comes second
 * and tells what it holds; until then this lets go of the same one, so the board never has a loop to
 * walk for ever, nor an item in a section that is gone. Called before the editor is made, which must
 * hear of a change after this.
 */
export function keepWhole(store: RecordStore<BoardItem>): () => void {
  /** What this person put elsewhere and the server has not changed since, the last at the end. */
  const mine = new Set<string>();
  return store.listen(({ updated, removed }, source) => {
    const moved: string[] = [];
    for (const [id, { before, after }] of updated) {
      if (before.parentId === after.parentId) continue;
      moved.push(id);
      mine.delete(id);
      if (source !== "remote") mine.add(id);
    }
    for (const id of removed.keys()) mine.delete(id);

    for (const id of moved) {
      const loop = loopFrom(store, id);
      if (loop.length === 0) continue;
      // The server holds no loop, and answers in order: this person's last change is what makes it.
      const last = [...mine].filter((one) => loop.includes(one)).at(-1) ?? loop.sort()[0];
      const item = last === undefined ? undefined : store.get(last);
      // As if the server had said it: it is not sent, and an undo does not bring it back.
      if (item) store.transact(() => store.put([{ ...item, parentId: null }]), "remote");
    }

    // A person who removes a section removes all it holds, which leaves nothing here.
    const sections = [...removed.values()].some(({ typeName }) => typeName === "section");
    if (source === "local" || !sections) return;
    // Left by this person's undo of a section, it goes to what held that one, which is theirs to
    // send. Left by the server, it waits on the page, in no loop, for the server to say where it is.
    const undone = source === "history";
    const left = [...store.values()].flatMap((item) => {
      const gone = item.parentId === null ? undefined : removed.get(item.parentId);
      if (!gone) return [];
      const holder = undone && gone.parentId !== null ? store.get(gone.parentId) : undefined;
      return { ...item, parentId: holder?.id ?? null };
    });
    if (left.length > 0) store.transact(() => store.put(left), source);
  });
}

/** The sections that hold each other, from one of them; none when it is in no loop. */
function loopFrom(store: RecordStore<BoardItem>, id: string): string[] {
  const path = new Set<string>();
  let at: string | null = id;
  while (at !== null && !path.has(at)) {
    path.add(at);
    at = store.get(at)?.parentId ?? null;
  }
  return at === id ? [...path] : [];
}
