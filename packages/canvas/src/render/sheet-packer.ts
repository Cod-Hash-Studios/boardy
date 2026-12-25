/** Shelves are this many texels high, or a multiple of it: few heights, so a freed place is reused. */
const HEIGHT_STEP = 16;

export interface Slot {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface Shelf {
  readonly y: number;
  readonly h: number;
  /** What is free on it, left to right, no two touching. */
  free: { x: number; w: number }[];
}

/**
 * Places rectangles on a square sheet and takes them back, in shelves: a shelf holds rectangles of
 * about its height side by side, and one left empty gives its height back to the sheet.
 */
export class SheetPacker {
  readonly #side: number;
  /** Top to bottom, covering the sheet whole; `free` of a whole width is an empty shelf. */
  #shelves: Shelf[];
  #used = 0;

  constructor(side: number) {
    this.#side = side;
    this.#shelves = [{ y: 0, h: side, free: [{ x: 0, w: side }] }];
  }

  /** The texels its slots hold. */
  get used(): number {
    return this.#used;
  }

  /** A place of `w` by `h`; `null` when none is left. */
  take(w: number, h: number): Slot | null {
    if (w <= 0 || h <= 0 || w > this.#side || h > this.#side) return null;
    const height = Math.min(this.#side, Math.ceil(h / HEIGHT_STEP) * HEIGHT_STEP);
    const shelf = this.#shelfFor(w, height);
    if (!shelf) return null;
    const gap = shelf.free.find((free) => free.w >= w);
    if (!gap) return null;
    const slot = { x: gap.x, y: shelf.y, w, h };
    gap.x += w;
    gap.w -= w;
    if (gap.w === 0) shelf.free.splice(shelf.free.indexOf(gap), 1);
    this.#used += w * h;
    return slot;
  }

  /** Gives back a place `take` gave. */
  give(slot: Slot): void {
    const at = this.#shelves.findIndex((shelf) => shelf.y === slot.y);
    const shelf = this.#shelves[at];
    if (!shelf) throw new Error("This place is of no shelf of the sheet");
    this.#used -= slot.w * slot.h;
    const next = shelf.free.findIndex((free) => free.x > slot.x);
    shelf.free.splice(next === -1 ? shelf.free.length : next, 0, { x: slot.x, w: slot.w });
    shelf.free = joined(shelf.free);
    if (this.#isEmpty(shelf)) this.#mergeAround(at);
  }

  #isEmpty(shelf: Shelf): boolean {
    return shelf.free[0]?.w === this.#side;
  }

  /** The lowest shelf with room, one half wasted at most, else a new one cut from an empty shelf. */
  #shelfFor(w: number, height: number): Shelf | null {
    let best: Shelf | null = null;
    let empty: Shelf | null = null;
    for (const shelf of this.#shelves) {
      if (shelf.h < height) continue;
      if (this.#isEmpty(shelf)) {
        if (!empty || shelf.h < empty.h) empty = shelf;
      } else if (
        shelf.h <= height * 1.5 &&
        (!best || shelf.h < best.h) &&
        shelf.free.some((free) => free.w >= w)
      ) {
        best = shelf;
      }
    }
    if (best && (best.h === height || !empty)) return best;
    if (!empty) return null;
    if (empty.h === height) return empty;
    const cut: Shelf = { y: empty.y, h: height, free: empty.free };
    const rest: Shelf = {
      y: empty.y + height,
      h: empty.h - height,
      free: [{ x: 0, w: this.#side }],
    };
    this.#shelves.splice(this.#shelves.indexOf(empty), 1, cut, rest);
    return cut;
  }

  #mergeAround(at: number): void {
    let first = at;
    let last = at;
    const emptyAt = (index: number) => {
      const shelf = this.#shelves[index];
      return shelf !== undefined && this.#isEmpty(shelf);
    };
    while (emptyAt(first - 1)) first--;
    while (emptyAt(last + 1)) last++;
    if (first === last) return;
    const merged = this.#shelves.slice(first, last + 1);
    const h = merged.reduce((sum, shelf) => sum + shelf.h, 0);
    const y = merged[0]?.y ?? 0;
    this.#shelves.splice(first, merged.length, { y, h, free: [{ x: 0, w: this.#side }] });
  }
}

function joined(free: readonly { x: number; w: number }[]): { x: number; w: number }[] {
  const out: { x: number; w: number }[] = [];
  for (const part of free) {
    const last = out.at(-1);
    if (last && last.x + last.w === part.x) last.w += part.w;
    else out.push({ ...part });
  }
  return out;
}
