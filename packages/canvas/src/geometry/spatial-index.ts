import RBush from "rbush";
import type { Bounds } from "./bounds";

interface Entry {
  readonly id: string;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Past one object in so many, the tree is made again: quicker than each taken out of it. */
const REBUILT_FROM = 8;

/**
 * Which objects are in a part of the board, without looking at each: an R-tree of their boxes. It
 * narrows, and an object's `Geometry` decides. The tree hears of a move once something is asked of
 * it: a drag tells it at each frame where hundreds are, and no one looks for them there.
 */
export class SpatialIndex {
  readonly #tree = new RBush<Entry>();
  readonly #entries = new Map<string, Entry>();
  /** What the tree has yet to hear of, by id: what it holds of it, if anything. */
  readonly #moved = new Map<string, Entry | undefined>();

  get size(): number {
    return this.#entries.size;
  }

  /** Adds the objects of these ids, or moves them to their box. */
  put(boxes: Iterable<readonly [id: string, box: Bounds]>): void {
    const moved: Entry[] = [];
    for (const [id, { x, y, w, h }] of boxes) {
      const entry = { id, minX: x, minY: y, maxX: x + w, maxY: y + h };
      // One box that is no number would hide its neighbours in the tree from every search.
      if (!Number.isFinite(entry.maxX - entry.minX + entry.maxY - entry.minY)) {
        throw new Error(`Object ${id} has no box on the board`);
      }
      moved.push(entry);
    }
    for (const entry of moved) {
      const { id } = entry;
      if (!this.#moved.has(id)) this.#moved.set(id, this.#entries.get(id));
      this.#entries.set(id, entry);
    }
  }

  /** Removes the objects of these ids; one it does not hold is passed over. */
  remove(ids: Iterable<string>): void {
    for (const id of ids) {
      const entry = this.#moved.has(id) ? this.#moved.get(id) : this.#entries.get(id);
      if (entry) this.#tree.remove(entry);
      this.#moved.delete(id);
      this.#entries.delete(id);
    }
  }

  /** The ids whose box meets this one, their sides included, in no order. */
  search({ x, y, w, h }: Bounds): string[] {
    if (this.#moved.size > 0) this.#settle();
    const found = this.#tree.search({ minX: x, minY: y, maxX: x + w, maxY: y + h });
    return found.map(({ id }) => id);
  }

  #settle(): void {
    if (this.#moved.size * REBUILT_FROM < this.size) {
      const now: Entry[] = [];
      for (const [id, was] of this.#moved) {
        if (was) this.#tree.remove(was);
        const entry = this.#entries.get(id);
        if (entry) now.push(entry);
      }
      this.#tree.load(now);
    } else this.#tree.clear().load([...this.#entries.values()]);
    this.#moved.clear();
  }
}
