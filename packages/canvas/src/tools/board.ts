import { stacked } from "../frames/stack";
import { type Bounds, enclosing, grown, holds, type Point } from "../geometry/bounds";
import type { Geometry } from "../geometry/geometry";
import { SpatialIndex } from "../geometry/spatial-index";
import { type BoardItem, isLine } from "../model/board-item";
import type { Diff } from "../model/diff";
import type { RecordStore } from "../model/record-store";
import { halfWidthOf } from "../shapes/line-width";
import { type Outline, outlineOf } from "./outline";

const NONE: ReadonlySet<string> = new Set();

/**
 * The board as hands meet it: what is where, what holds what, what is grouped. It hears the store,
 * so inside a transaction only `get()` and `geometry()` know what the transaction changed.
 */
export class Board {
  readonly #store: RecordStore<BoardItem>;
  readonly #outlines: readonly Outline[];
  readonly #index = new SpatialIndex();
  /** Those the index has yet to be told of: a drag tells it nothing until someone asks. */
  readonly #stale = new Set<string>();
  /** Counts what changed, as it is told to the index (`ageOf`). */
  #age = 0;
  /** A record never changes, so its geometry holds as long as it does. */
  readonly #geometries = new WeakMap<BoardItem, Geometry>();
  readonly #held = new Map<string, Set<string>>();
  readonly #groups = new Map<string, Set<string>>();
  readonly #stop: () => void;

  constructor(store: RecordStore<BoardItem>, outlines: readonly Outline[] = []) {
    this.#store = store;
    this.#outlines = outlines;
    for (const item of store.values()) this.#add(item);
    this.#stop = store.listen((diff) => this.#hear(diff));
  }

  close(): void {
    this.#stop();
  }

  get(id: string): BoardItem | undefined {
    return this.#store.get(id);
  }

  items(ids: Iterable<string>): BoardItem[] {
    const items: BoardItem[] = [];
    for (const id of ids) {
      const item = this.#store.get(id);
      if (item) items.push(item);
    }
    return items;
  }

  geometry(item: BoardItem): Geometry {
    let geometry = this.#geometries.get(item) ?? null;
    if (!geometry) {
      for (const outline of this.#outlines) geometry ??= outline(item);
      geometry ??= outlineOf(item);
      this.#geometries.set(item, geometry);
    }
    return geometry;
  }

  /** How far from its geometry an item is drawn: half its line's width. */
  halfWidthOf(item: BoardItem): number {
    return this.geometry(item).halfWidth ?? halfWidthOf(item);
  }

  /** These are elsewhere with no change of their own: arrows, what they are on having moved. */
  forget(ids: Iterable<string>): void {
    for (const item of this.items(ids)) {
      this.#geometries.delete(item);
      this.#stale.add(item.id);
    }
  }

  /** The box about these, turned ones and lines whole. */
  boundsOf(items: readonly BoardItem[]): Bounds | null {
    return enclosing(items.map((item) => this.geometry(item).bounds));
  }

  /** What a section holds of its own, or the page itself for `null`. */
  heldBy(id: string | null): ReadonlySet<string> {
    return this.#held.get(id ?? "") ?? NONE;
  }

  groupOf(group: string): ReadonlySet<string> {
    return this.#groups.get(group) ?? NONE;
  }

  /** These ids and all that they hold, at any depth. */
  withHeld(ids: Iterable<string>): Set<string> {
    const all = new Set(ids);
    // A set gives what is added to it while it is read.
    for (const id of all) for (const held of this.heldBy(id)) all.add(held);
    return all;
  }

  /** The sections an item is in, the nearest first. */
  *holdersOf(item: BoardItem): Generator<BoardItem> {
    let holder = item.parentId === null ? undefined : this.#store.get(item.parentId);
    while (holder) {
      yield holder;
      holder = holder.parentId === null ? undefined : this.#store.get(holder.parentId);
    }
  }

  /** These ids, those one of the others holds left out. */
  roots(ids: ReadonlySet<string>): Set<string> {
    const held = (item: BoardItem) => {
      for (const { id } of this.holdersOf(item)) if (ids.has(id)) return true;
      return false;
    };
    return new Set(this.items(ids).flatMap((item) => (held(item) ? [] : item.id)));
  }

  /** Locked itself, or in a section that is. */
  isLocked(item: BoardItem): boolean {
    if (item.locked) return true;
    for (const holder of this.holdersOf(item)) if (holder.locked) return true;
    return false;
  }

  /**
   * What may meet a box, a line by its width, in no order: the geometry of each decides. `but` are
   * left out: what a hand holds is somewhere else at each frame, and is told to no index for its own
   * gesture's sake.
   */
  near(box: Bounds, but: ReadonlySet<string> = NONE): BoardItem[] {
    this.ageOf(but);
    return this.items(this.#index.search(box).filter((id) => !but.has(id)));
  }

  /**
   * A number that stays the same as long as nothing changed on the board but these: what a gesture
   * read of all it does not hold is still true.
   */
  ageOf(but: ReadonlySet<string>): number {
    for (const id of this.#stale) {
      if (but.has(id)) continue;
      this.#stale.delete(id);
      this.#age++;
      const item = this.#store.get(id);
      if (item) {
        this.#index.put([[id, grown(this.geometry(item).bounds, this.halfWidthOf(item))]]);
      }
    }
    return this.#age;
  }

  /**
   * What a press at a point is for: what lies on top there, `slack` about the ink of a line and of
   * the outline of an unfilled shape. Inside that shape the press is for what shows through it, and for the shape
   * itself where that is the bare board or a section's ground. A locked item is passed through.
   */
  at(point: Point, slack: number): BoardItem | null {
    let top: BoardItem | null = null;
    let about: BoardItem | null = null;
    for (const item of this.near(grown({ ...point, w: 0, h: 0 }, slack))) {
      const distance = this.geometry(item).distanceTo(point) - this.halfWidthOf(item);
      const hollow = item.typeName === "object" && item.kind === "shape" && item.fill === undefined;
      if (distance <= 0 || (distance <= slack && (hollow || isLine(item)))) {
        if ((!top || this.compare(item, top) > 0) && !this.isLocked(item)) top = item;
      } else if (hollow && outlineOf(item, true).distanceTo(point) === 0) {
        if ((!about || this.compare(item, about) > 0) && !this.isLocked(item)) about = item;
      }
    }
    if (about && top?.typeName === "section" && this.compare(about, top) > 0) return about;
    return top ?? about;
  }

  /**
   * What a marquee takes: all it meets, but a section only whole, or none could be drawn inside one.
   */
  inside(box: Bounds): BoardItem[] {
    return this.near(box).filter((item) => {
      const geometry = this.geometry(item);
      const taken =
        item.typeName === "section" ? holds(box, geometry.bounds) : geometry.touches(box);
      return taken && !this.isLocked(item);
    });
  }

  /** The order things are drawn and pressed in, below zero for `a` under `b`. */
  compare(a: BoardItem, b: BoardItem): number {
    return stacked(this, a, b);
  }

  #hear({ added, updated, removed }: Diff<BoardItem>): void {
    for (const item of removed.values()) this.#drop(item);
    for (const item of added.values()) this.#add(item);
    for (const [id, { before, after }] of updated) {
      if (before.parentId === after.parentId && before.group === after.group) this.#stale.add(id);
      else {
        this.#unlink(before);
        this.#add(after);
      }
    }
  }

  #add(item: BoardItem): void {
    this.#stale.add(item.id);
    join(this.#held, item.parentId ?? "", item.id);
    for (const group of item.group ?? []) join(this.#groups, group, item.id);
  }

  #drop(item: BoardItem): void {
    this.#stale.delete(item.id);
    this.#age++;
    this.#index.remove([item.id]);
    this.#unlink(item);
  }

  #unlink(item: BoardItem): void {
    leave(this.#held, item.parentId ?? "", item.id);
    for (const group of item.group ?? []) leave(this.#groups, group, item.id);
  }
}

function join(sets: Map<string, Set<string>>, key: string, id: string): void {
  const set = sets.get(key);
  if (set) set.add(id);
  else sets.set(key, new Set([id]));
}

function leave(sets: Map<string, Set<string>>, key: string, id: string): void {
  const set = sets.get(key);
  set?.delete(id);
  if (set?.size === 0) sets.delete(key);
}
