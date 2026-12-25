import type { BoardItem } from "../model/board-item";
import type { Board } from "../tools/board";

/** Past any layer a board has: a kind stays over another until someone puts an item past it. */
const APART = 2 ** 20;
const GROUNDS = { section: -2 * APART, screen: -APART, object: 0 } as const;

/**
 * How high an item is among those beside it, whatever their kinds. An item goes to a height `to` by
 * the layer `(layer ?? 0) + to - heightOf(item)`; with no layer, boards look as they always did.
 */
export function heightOf(item: BoardItem): number {
  return GROUNDS[item.typeName] + (item.layer ?? 0);
}

/**
 * The one order things are drawn and pressed in, below zero for `a` under `b`: a section, then all it
 * holds, then what is over that section. Beside each other, by height, the larger under the smaller.
 */
export function stacked(board: Board, a: BoardItem, b: BoardItem): number {
  if (a.parentId === b.parentId) return beside(a, b);
  const [pathA, pathB] = [pathOf(board, a), pathOf(board, b)];
  for (let level = 0; ; level++) {
    const [one, other] = [pathA[level], pathB[level]];
    if (!one || !other) return pathA.length - pathB.length;
    if (one.id !== other.id) return beside(one, other);
  }
}

/** From the page's own level down to the item. */
function pathOf(board: Board, item: BoardItem): BoardItem[] {
  return [item, ...board.holdersOf(item)].reverse();
}

/** The order of two that one thing holds. */
export function beside(a: BoardItem, b: BoardItem): number {
  const height = heightOf(a) - heightOf(b);
  if (height !== 0) return height;
  const larger = groundOf(b) - groundOf(a);
  if (larger !== 0) return larger;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

/** What the larger goes under the smaller by: the room a section or a shape takes; -1 for the rest. */
function groundOf(item: BoardItem): number {
  return item.typeName === "section" || (item.typeName === "object" && item.kind === "shape")
    ? item.w * item.h
    : -1;
}

/** Whether an item changed so may have another place in the pile. */
export function isRestacked(before: BoardItem, after: BoardItem): boolean {
  return (
    before.parentId !== after.parentId ||
    heightOf(before) !== heightOf(after) ||
    groundOf(before) !== groundOf(after)
  );
}

/** Between two places of the pile, room for what comes there: it moves no other. */
const ROOM = 2 ** 10;

/**
 * The place of each of a board's items in its one pile, rising from the bottom, as `stacked` has any
 * two. Each keeps the place `was` gives it, but for those that went over or under others.
 */
export function pileOf(
  items: Iterable<BoardItem>,
  was: ReadonlyMap<string, number> = new Map(),
): ReadonlyMap<string, number> {
  const ids = pileUp(items);
  const kept = risingOf(ids, was);
  const places = new Map<string, number>();
  let under: number | null = null;
  for (let at = 0; at < ids.length; ) {
    let next = at;
    while (next < ids.length && !kept.has(ids[next] ?? "")) next++;
    const over = was.get(ids[next] ?? "") ?? null;
    const count = next - at;
    const from: number = under ?? (over === null ? 0 : over - ROOM * (count + 1));
    const by = over === null ? ROOM : Math.floor((over - from) / (count + 1));
    // No room is left between two: all are laid anew.
    if (by < 1) return pileOf(items);
    for (let nth = 0; nth < count; nth++) places.set(ids[at + nth] ?? "", from + by * (nth + 1));
    if (over !== null) places.set(ids[next] ?? "", over);
    under = over;
    at = next + 1;
  }
  return places;
}

/** The most of these whose places already rise one after another. */
function risingOf(ids: readonly string[], was: ReadonlyMap<string, number>): Set<string> {
  /** By length, how the run of that length whose last place is lowest ends. */
  const ends: { readonly id: string; readonly place: number }[] = [];
  const befores = new Map<string, string | null>();
  for (const id of ids) {
    const place = was.get(id);
    if (place === undefined) continue;
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((ends[middle]?.place ?? 0) < place) low = middle + 1;
      else high = middle;
    }
    const before = ends[low - 1]?.id ?? null;
    ends[low] = { id, place };
    befores.set(id, before);
  }
  const rising = new Set<string>();
  for (let id = ends.at(-1)?.id ?? null; id !== null; id = befores.get(id) ?? null) rising.add(id);
  return rising;
}

/** The ids of a board's items, bottom first: what each holds is just over it. */
function pileUp(items: Iterable<BoardItem>): string[] {
  const all = new Map([...items].map((item) => [item.id, item]));
  const heldBy = new Map<string | null, BoardItem[]>();
  for (const item of all.values()) {
    // Held by one the board has not: on the page itself.
    const holder = item.parentId !== null && all.has(item.parentId) ? item.parentId : null;
    const known = heldBy.get(holder);
    if (known) known.push(item);
    else heldBy.set(holder, [item]);
  }
  const pile: string[] = [];
  const lay = (holder: string | null) => {
    const held = heldBy.get(holder) ?? [];
    heldBy.delete(holder);
    for (const { id } of held.sort(beside)) {
      pile.push(id);
      lay(id);
    }
  };
  lay(null);
  return pile;
}
