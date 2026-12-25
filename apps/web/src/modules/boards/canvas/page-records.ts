import { enclosing, holds, tenths } from "@app/canvas/geometry/bounds";
import { type BoardItem, isLine } from "@app/canvas/model/board-item";
import { changedFields } from "@app/canvas/model/diff";
import type { BoardObject } from "@app/types/modules/boards/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { kindAt } from "../engine/apply";
import { type Hold, heldOf, type PageChange, type Rect } from "../engine/changes";
import type { PageNode, PageSnapshot } from "../engine/page-store";
import { containerAt } from "../engine/tree";
import { itemOf } from "./page-ranks";

/** The page's zones, sections, screens and drawn objects as the editor's records, and back. */

type Drawn = Extract<BoardItem, { typeName: "object" }>;

/**
 * A node as a record. `was` is the record it had: what did not change of it stays the same object, or
 * a gesture would take a list read again for one someone else wrote.
 */
export function recordOf(node: PageNode, page: PageSnapshot, was?: BoardItem): BoardItem | null {
  const made = itemOf(node);
  if (!made) return null;
  const isLoose = made.typeName === "object" && made.parentId === null;
  return keeping(isLoose ? { ...made, parentId: sectionUnder(made, page) } : made, was);
}

/**
 * What was drawn before the page kept a drawing's section is in the one it lies on, as a drop here
 * has it: a line wholly in it, anything else by its middle, and never one that is locked, or what
 * is drawn over it would leave the hand.
 */
function sectionUnder(item: Drawn, page: PageSnapshot): string | null {
  const { x, y, w, h } = item;
  const points = isLine(item)
    ? item.points.map((at) => ({ x: x + at.x, y: y + at.y, w: 0, h: 0 }))
    : null;
  const box = points ? enclosing(points) : { x, y, w, h };
  if (!box) return null;
  const nodes = openIn(page);
  const closed = new Set<string>();
  if (points) for (const one of nodes.values()) if (!holds(one, box)) closed.add(one.id);
  return containerAt({ nodes }, box.x + box.w / 2, box.y + box.h / 2, closed)?.id ?? null;
}

const open = new WeakMap<PageSnapshot, PageSnapshot["nodes"]>();

/** The page's sections that take in what lies on them, made once for all that is read of a page. */
function openIn(page: PageSnapshot): PageSnapshot["nodes"] {
  const known = open.get(page);
  if (known) return known;
  const nodes = [...page.nodes].filter(([, one]) => one.kind !== "object" && !isLocked(one, page));
  const made = new Map(nodes);
  open.set(page, made);
  return made;
}

/** Locked itself, or in a section that is. */
function isLocked(section: PageNode, page: PageSnapshot): boolean {
  for (let at: PageNode | undefined = section; at; at = page.nodes.get(at.parentId ?? ""))
    if (at.locked) return true;
  return false;
}

/**
 * A page read again: a node it did not change is the very object it was, and tells by that alone that
 * nothing drawn or held of it is to be made again. A screen's addresses are signed anew each time.
 */
export function keptFrom(before: PageSnapshot, page: PageSnapshot): PageSnapshot {
  const nodes = new Map<string, PageNode>();
  for (const [id, node] of page.nodes) {
    const was = before.nodes.get(id);
    nodes.set(id, was && isSame(was, node) ? was : node);
  }
  return { ...page, nodes };
}

function isSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const [one, other] = [Object.entries(a), new Map(Object.entries(b))];
  return (
    one.length === other.size &&
    one.every(([field, value]) => other.has(field) && isSame(value, other.get(field)))
  );
}

export function keeping<T extends BoardItem>(made: T, was: BoardItem | undefined): T {
  if (!was) return made;
  const kept = { ...made };
  const before: Record<string, unknown> = { ...was };
  for (const field in kept) {
    const value = kept[field];
    if (typeof value !== "object" || value === null) continue;
    if (JSON.stringify(value) === JSON.stringify(before[field]))
      kept[field] = before[field] as typeof value;
  }
  return kept;
}

/** A type as nothing may change it: what a record is, and the API's own types do not say. */
type Frozen<T> = T extends object ? { readonly [Key in keyof T]: Frozen<T[Key]> } : T;

/** What a page stores of a drawn record, without the addresses its files are read at. */
export function storedOf(item: Drawn): BoardObject {
  const {
    id: _id,
    typeName: _type,
    parentId: _parent,
    x: _x,
    y: _y,
    w: _w,
    h: _h,
    color: _c,
    ...own
  } = item;
  const object = own satisfies Frozen<BoardObject> as BoardObject;
  // Finer than a screen shows: a long line, stretched too, stays a small request.
  return object.kind === "draw" ? { ...object, points: object.points.map(tenths) } : object;
}

/** The same as the page shows it, its files read where one of its images reads them already. */
function shownOf(item: Drawn, page: PageSnapshot): BoardObject {
  const object = storedOf(item);
  if (object.kind !== "image") return object;
  const { fileKey, video } = object;
  const shown = imageOf(page.nodes.get(item.id)) ?? imageOn(page, fileKey);
  if (!shown) return object;
  return {
    ...object,
    url: shown.url,
    ...(video ? { video: { ...video, url: shown.video?.url } } : {}),
  };
}

const imageOf = (node: PageNode | undefined) =>
  node?.object?.kind === "image" ? node.object : null;

function imageOn(page: PageSnapshot, fileKey: string) {
  for (const node of page.nodes.values()) {
    const image = imageOf(node);
    if (image?.fileKey === fileKey) return image;
  }
  return null;
}

/**
 * The page with these records in place of what it holds: a gesture under way, drawn before it is
 * written. One that is on the page no more is left out.
 */
export function overlaid(
  page: PageSnapshot,
  ids: Iterable<string>,
  get: (id: string) => BoardItem | undefined,
  base: ReadonlyMap<string, BoardItem>,
): PageSnapshot {
  const nodes = new Map(page.nodes);
  const screens = new Map(page.screens);
  for (const id of ids) {
    const item = get(id);
    if (!item) {
      nodes.delete(id);
      screens.delete(id);
      continue;
    }
    const { x, y, w, h, parentId } = item;
    if (item.typeName === "screen") {
      const source = screens.get(id);
      if (source) screens.set(id, { ...source, ...BARE, parentId, x, y, w, h, ...heldOf(item) });
      continue;
    }
    const was = page.nodes.get(id);
    if (item.typeName === "section") {
      const kind = kindAt(parentId);
      const depth = was?.depth ?? 0;
      const { name, color } = item;
      const place = { parentId, x, y, w, h };
      nodes.set(id, { id, kind, depth, name, object: null, color, ...place, ...heldOf(item) });
      continue;
    }
    const before = base.get(id);
    const isMoved = before && changedFields(before, item).every((field) => PLACE.has(field));
    const object = (isMoved && was?.object) || shownOf(item, page);
    const { color } = item;
    const plain = { id, kind: "object", parentId, depth: 0, name: "" } as const;
    nodes.set(id, { ...plain, object, color, x, y, w, h });
  }
  return { ...page, nodes, screens };
}

const BARE = { group: undefined, locked: undefined, layer: undefined };

const PLACE: ReadonlySet<string> = new Set(["x", "y", "w", "h", "parentId"]);
/** What a page keeps of an object beside its drawing. */
const BESIDE: ReadonlySet<string> = new Set([...PLACE, "color"]);

/** What a hand wrote of a section's or a screen's groups, lock and layer; null for nothing. */
function holdOf(was: BoardItem, now: BoardItem): Hold | null {
  const hold = {
    ...(sameList(was.group, now.group) ? {} : { group: now.group ?? null }),
    ...(was.locked === now.locked ? {} : { locked: now.locked ?? null }),
    ...(was.layer === now.layer ? {} : { layer: now.layer ?? null }),
  };
  return Object.keys(hold).length > 0 ? hold : null;
}

const sameList = (a: readonly string[] = [], b: readonly string[] = []) =>
  a.length === b.length && a.every((one, at) => one === b[at]);

const placed = ({ x, y, w, h }: Rect): Rect => ({ x, y, w, h });

/**
 * What brings the page from `base`, the records it holds, to the ones these ids have now, in the order
 * it takes them: what is made before what goes into it, what is removed last.
 */
export function changesOf(
  ids: Iterable<string>,
  get: (id: string) => BoardItem | undefined,
  base: ReadonlyMap<string, BoardItem>,
  page: PageSnapshot,
): PageChange[] {
  const made: { change: PageChange; rank: number }[] = [];
  const homes: PageChange[] = [];
  const looks: PageChange[] = [];
  const removed: PageChange[] = [];
  const all = [...ids];
  const gone = new Set(all.filter((id) => base.has(id) && !get(id)));
  for (const id of all) {
    const was = base.get(id);
    const now = get(id);
    if (!now) {
      // A screen is an agent's file, no hand removes it; what a removed section holds goes with it.
      if (!was || was.typeName === "screen") continue;
      // As the page has it: what only lies on a section is removed by itself.
      const holder = page.nodes.get(id)?.parentId ?? null;
      if (holder !== null && gone.has(holder)) continue;
      removed.push({ type: "node.remove", id });
      continue;
    }
    if (!was) {
      // Nor makes one.
      if (now.typeName === "screen") continue;
      made.push({ change: createOf(now, page), rank: rankOf(now, get) });
      continue;
    }
    const hold = holdOf(was, now);
    if (now.typeName === "screen") {
      if (now.parentId !== was.parentId)
        homes.push({ type: "screen.reparent", id, parentId: now.parentId });
      if (now.w !== was.w)
        looks.push({ type: "screen.resize", id, ...placed(now), w: sideOf(now.w), h: was.h });
      else if (now.x !== was.x || now.y !== was.y)
        looks.push({ type: "screen.move", id, x: now.x, y: now.y });
      if (hold) looks.push({ type: "screen.hold", id, ...hold });
      continue;
    }
    // What the page has in no section, drawn on one, is in it from the first time a hand places it.
    const isPlaced =
      now.parentId !== was.parentId || JSON.stringify(placed(now)) !== JSON.stringify(placed(was));
    if (isPlaced && now.parentId !== (page.nodes.get(id)?.parentId ?? null))
      homes.push({ type: "node.reparent", id, parentId: now.parentId });
    if (now.typeName === "section" && was.typeName === "section" && now.name !== was.name)
      looks.push({ type: "node.rename", id, name: now.name });
    if (now.w !== was.w || now.h !== was.h) looks.push({ type: "node.resize", id, ...placed(now) });
    else if (now.x !== was.x || now.y !== was.y)
      looks.push({ type: "node.move", id, x: now.x, y: now.y });
    if (was.typeName === "screen") continue;
    if (now.color !== was.color) looks.push({ type: "node.recolor", id, color: now.color });
    if (now.typeName !== "object" || was.typeName !== "object") {
      if (hold) looks.push({ type: "node.hold", id, ...hold });
      continue;
    }
    const isRedrawn = changedFields(was, now).some(
      (field) => !BESIDE.has(field) && JSON.stringify(was[field]) !== JSON.stringify(now[field]),
    );
    if (isRedrawn) looks.push({ type: "node.redraw", id, object: shownOf(now, page) });
  }
  const locked = new Set(
    looks.flatMap((one) => (one.type === "node.hold" && one.locked ? one.id : [])),
  );
  if (locked.size > 0) homes.push(...heldOnly(locked, get, base, page, homes));
  made.sort((a, b) => a.rank - b.rank);
  return [...made.map(({ change }) => change), ...homes, ...looks, ...removed];
}

/** What only lies on sections being locked, written in them: locked, they take in nothing more. */
function heldOnly(
  locked: ReadonlySet<string>,
  get: (id: string) => BoardItem | undefined,
  base: ReadonlyMap<string, BoardItem>,
  page: PageSnapshot,
  homes: readonly PageChange[],
): PageChange[] {
  const written = new Set(homes.map((one) => "id" in one && one.id));
  return [...base.keys()].flatMap((id): PageChange[] => {
    const item = get(id);
    if (item?.typeName !== "object" || item.parentId === null || written.has(id)) return [];
    if (page.nodes.get(id)?.parentId !== null) return [];
    let at: string | null = item.parentId;
    while (at !== null && !locked.has(at)) at = get(at)?.parentId ?? null;
    return at === null ? [] : [{ type: "node.reparent", id, parentId: item.parentId }];
  });
}

function createOf(
  item: Exclude<BoardItem, { typeName: "screen" }>,
  page: PageSnapshot,
): PageChange {
  const { id, color, parentId } = item;
  const own = { id, color, parentId, ...placed(item) };
  if (item.typeName === "object") {
    const object = shownOf(item, page);
    return { type: "node.create", node: { ...own, kind: "object", name: "", object } };
  }
  const { name } = item;
  return {
    type: "node.create",
    node: { ...own, kind: kindAt(parentId), name, object: null, ...heldOf(item) },
  };
}

/** Sections by their level, then what is drawn, the arrows last: each after what it names. */
function rankOf(item: BoardItem, get: (id: string) => BoardItem | undefined): number {
  if (item.typeName === "object") return item.kind === "arrow" ? 1001 : 1000;
  let rank = 0;
  for (let id = item.parentId; id !== null && rank < 999; id = get(id)?.parentId ?? null) rank++;
  return rank;
}

const sideOf = (side: number) =>
  Math.min(SCREEN_LIMITS.maxSize, Math.max(SCREEN_LIMITS.minSize, Math.round(side)));
