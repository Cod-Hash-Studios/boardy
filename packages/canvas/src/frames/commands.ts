import type { BoardItem } from "../model/board-item";
import { LIMITS } from "../model/limits";
import type { Board } from "../tools/board";
import type { Editor } from "../tools/editor";
import { unitOf } from "../tools/pick";
import type { Binding } from "../tools/tool";

/** Makes one group of what is selected, in the nearest section that holds it all. */
export function group(editor: Editor): void {
  const { board } = editor;
  const items = editor.free();
  const [first] = items;
  if (!first || items.length < 2) return;
  const ids = new Set(items.map(({ id }) => id));
  const made = editor.newId();
  /** The groups the new one takes whole. */
  const within = new Set(items.flatMap((item) => item.group ?? []));
  for (const one of within)
    if ([...board.groupOf(one)].some((id) => !ids.has(id))) within.delete(one);
  // The others they all are in stay about it.
  const about = (first.group ?? []).filter(
    (one) => !within.has(one) && items.every((item) => item.group?.includes(one)),
  );
  const parentId = holderOf(board, items);
  const grouped = items.map((item) => {
    const kept = (item.group ?? []).filter((one) => within.has(one));
    return { ...item, parentId, group: [...kept, made, ...about] };
  });
  if (grouped.some((item) => item.group.length > LIMITS.groups)) return;
  editor.step(() => editor.write(grouped));
  const { entered } = editor.selection;
  editor.select(ids, entered !== null && about.includes(entered) ? entered : null);
}

/** The nearest section that holds all of these, `null` for the page. */
function holderOf(board: Board, [first, ...others]: readonly BoardItem[]): string | null {
  const paths = others.map((item) => new Set([...board.holdersOf(item)].map(({ id }) => id)));
  for (const { id } of first ? board.holdersOf(first) : []) {
    if (paths.every((path) => path.has(id))) return id;
  }
  return null;
}

/** Undoes the outermost group of each thing selected, under the one entered. */
export function ungroup(editor: Editor): void {
  const { board, selection } = editor;
  const undone = new Set<string>();
  for (const item of editor.free()) {
    const { group } = unitOf(board, item, selection.entered);
    if (group !== null) undone.add(group);
  }
  const ids = new Set([...undone].flatMap((one) => [...board.groupOf(one)]));
  if (ids.size === 0) return;
  const freed = board.items(ids).map((item): BoardItem => {
    const { group: groups = [], ...alone } = item;
    const left = groups.filter((one) => !undone.has(one));
    return left.length === 0 ? alone : { ...item, group: left };
  });
  editor.step(() => editor.write(freed));
}

/** Locks what is selected, or frees it when all of it is locked. It stays selected. */
export function toggleLock(editor: Editor): void {
  const items = editor.selected();
  const open = items.filter(({ locked }) => !locked);
  if (items.length === 0) return;
  editor.step(() =>
    editor.write(open.length > 0 ? open.map((item) => ({ ...item, locked: true })) : freed(items)),
  );
}

/** Frees all that is locked on the board. */
export function unlockAll(editor: Editor): void {
  const locked = [...editor.store.values()].filter((item) => item.locked);
  if (locked.length > 0) editor.step(() => editor.write(freed(locked)));
}

function freed(items: readonly BoardItem[]): BoardItem[] {
  return items.map(({ locked: _, ...item }) => item);
}

export const holdingKeys: readonly Binding[] = [
  { key: "g", command: true, run: group },
  { key: "g", command: true, shift: true, run: ungroup },
  { key: "l", command: true, shift: true, run: toggleLock },
];
