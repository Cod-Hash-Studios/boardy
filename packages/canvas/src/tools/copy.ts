import type { BoardItem } from "../model/board-item";
import type { Board } from "./board";
import type { Editor } from "./editor";

/**
 * Copies of items and of all they hold, under new ids. What ties two of them, a section, a group,
 * an arrow's end, ties their copies; those of a part of a group are in that group too; an arrow's end on anything else is let go, or the copy would
 * not follow the hand.
 */
export function copiesOf(
  board: Board,
  roots: Iterable<string>,
  newId: () => string,
): { readonly copies: BoardItem[]; readonly idOf: ReadonlyMap<string, string> } {
  const items = board.items(board.withHeld(roots));
  const idOf = new Map(items.map(({ id }) => [id, newId()]));
  const groups = new Map<string, string>();
  const groupOf = (group: string) => {
    const isWhole = () => [...board.groupOf(group)].every((id) => idOf.has(id));
    const copy = groups.get(group) ?? (isWhole() ? newId() : group);
    groups.set(group, copy);
    return copy;
  };
  const copies = items.map((item): BoardItem => {
    const tie = {
      id: idOf.get(item.id) ?? item.id,
      parentId: item.parentId && (idOf.get(item.parentId) ?? item.parentId),
      ...(item.group ? { group: item.group.map(groupOf) } : {}),
    };
    if (item.typeName === "screen") return { ...item, ...tie, copyOf: item.copyOf ?? item.id };
    if (item.typeName === "section" || item.kind !== "arrow") return { ...item, ...tie };
    const end = (id: string | null) => (id === null ? null : (idOf.get(id) ?? null));
    return { ...item, ...tie, fromId: end(item.fromId), toId: end(item.toId) };
  });
  return { copies, idOf };
}

/** Selects copies, in the group entered while they are in it. */
export function selectCopies(editor: Editor, ids: readonly string[], entered: string | null): void {
  const isIn =
    entered !== null && editor.board.items(ids).every((one) => one.group?.includes(entered));
  editor.select(ids, isIn ? entered : null);
}
