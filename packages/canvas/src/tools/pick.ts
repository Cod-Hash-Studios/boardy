import type { Bounds } from "../geometry/bounds";
import type { BoardItem } from "../model/board-item";
import type { Board } from "./board";
import type { Editor, Selection } from "./editor";

/** What a press on an item is for: the outermost group it is in, under the one entered. */
export function unitOf(
  board: Board,
  item: BoardItem,
  entered: string | null,
): Selection & { readonly group: string | null } {
  const groups = item.group ?? [];
  const at = entered === null ? -1 : groups.indexOf(entered);
  const group = groups[(at === -1 ? groups.length : at) - 1] ?? null;
  const ids = group === null ? new Set([item.id]) : board.groupOf(group);
  return { ids, group, entered: at === -1 ? null : entered };
}

/** The item itself, past every group it is in. */
export function itselfOf(item: BoardItem): Selection {
  return { ids: new Set([item.id]), entered: item.group?.[0] ?? null };
}

/** Adds to a selection; what is in one of the new ones, or holds one, leaves it. */
export function joined(board: Board, was: Iterable<string>, ids: ReadonlySet<string>): Set<string> {
  const holders = new Set<string>();
  for (const item of board.items(ids)) {
    for (const { id } of board.holdersOf(item)) holders.add(id);
  }
  const kept = [...was].filter((id) => !holders.has(id));
  const all = new Set([...kept, ...ids]);
  const out = (item: BoardItem) => {
    for (const { id } of board.holdersOf(item)) if (ids.has(id)) return true;
    return false;
  };
  for (const item of board.items(kept)) if (out(item)) all.delete(item.id);
  return all;
}

/** Selects what a marquee or a lasso took, groups whole, besides `was`. */
export function takeIn(editor: Editor, taken: readonly BoardItem[], was: ReadonlySet<string>) {
  const { board } = editor;
  const ids = new Set<string>();
  const groups = new Set<string>();
  for (const { id, group } of taken) {
    const outer = group?.at(-1);
    if (outer === undefined) ids.add(id);
    else groups.add(outer);
  }
  for (const group of groups) for (const id of board.groupOf(group)) ids.add(id);
  const roots = board.roots(ids);
  editor.select(was.size === 0 ? roots : joined(board, was, roots));
}

/** In CSS pixels: how far from a line a press still has it. */
const SLACK = 6;

export function slackAt(editor: Editor): number {
  return SLACK / editor.camera.zoom;
}

/** In the order a person reads them, row after row, for the keys that go from one to the next. */
export function asRead<T>(items: readonly T[], boxOf: (item: T) => Bounds): T[] {
  const placed = items.map((item) => ({ item, box: boxOf(item) }));
  placed.sort(({ box: a }, { box: b }) => a.y - b.y || a.x - b.x);
  const rows: (typeof placed)[] = [];
  for (const one of placed) {
    const row = rows.find(([first]) => first && isBeside(first.box, one.box));
    if (row) row.push(one);
    else rows.push([one]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.box.x - b.box.x).map(({ item }) => item));
}

/** Whether two things are of one row: their tops are apart by half the shorter at most. */
function isBeside(a: Bounds, b: Bounds): boolean {
  return Math.abs(a.y - b.y) <= Math.min(a.h, b.h) / 2;
}
