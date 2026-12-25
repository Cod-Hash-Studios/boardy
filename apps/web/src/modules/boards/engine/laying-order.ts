import type { ScreenBox } from "./screen-box";

export interface Wanted {
  dist: number;
  id: string;
  ahead: boolean;
  /** Too small to be live as it was queued: its page laid hidden. */
  hidden: boolean;
  /** Live in the view as it was queued: its page, laid, counts as seen. */
  seen: boolean;
  e: ScreenBox;
}

/** A page laid: how far its screen stands, whether it shows (live, near the view), whether it was seen. */
export type Laid = [dist: number, id: string, shows: boolean, seen: boolean];

/**
 * The pages read at once while a page takes long to load, and once one loaded fast: on a slow
 * link twelve read together took 35 to 63 s each where one alone took 10 (measured from a
 * browser with nothing kept, 13/12/2026), and the one a person looks at waited behind the others.
 */
const LOADING_SLOW = 2;
const LOADING_FAST = 6;
/** A page loaded faster than this, in milliseconds, says the link is fast. */
const FAST_LOAD_MS = 1500;
/** A page still loading after this long, in milliseconds, holds the others back no more. */
export const LOADING_LONG_MS = 20_000;

/** What the order asks of the pages laid, and does to one that gives way. */
interface LaidPages {
  readonly frameOf: (id: string) => HTMLIFrameElement | null | undefined;
  /** Whether a screen's page must stay as it is. */
  readonly isKept: (id: string) => boolean;
  readonly takeAway: (id: string) => void;
}

/** Which page is laid next and which gives way to it, and how many the link reads at once. */
export class LayingOrder {
  /**
   * The screens whose page is to be laid, the nearest first, each with how far it stands: the live
   * ones, then those laid ahead, hidden, at rest (`ahead`), with their element for their slot.
   */
  #queue: Wanted[] = [];
  /**
   * The pages laid, the first to give way first: those never looked at that show nothing, then
   * those seen that show nothing, then those that show; the farthest first in each.
   */
  #giving: Laid[] = [];
  /** The pages whose screen was live in the view once: they give way after those never looked at. */
  readonly #seen = new WeakSet<HTMLIFrameElement>();
  /** The queue was just made: its first is the screen nearest the view's middle. */
  #nearest = false;
  /** The pages laid whose load has not come, each with when it was laid. */
  readonly #loading = new Map<HTMLIFrameElement, number>();
  /** How long the last page to load took, in milliseconds: the link's speed, as the layer knows it. */
  #loadMs = Number.POSITIVE_INFINITY;
  readonly #max: number;
  readonly #pages: LaidPages;

  /** `max`: the pages kept at once, hidden or shown. */
  constructor(max: number, pages: LaidPages) {
    this.#max = max;
    this.#pages = pages;
  }

  /** The order made again, as the view was just looked at: live pages wanted, those ahead, those laid. */
  make(candidates: Wanted[], ahead: Wanted[], lit: Laid[]): void {
    candidates.sort((a, b) => a.dist - b.dist);
    // As many laid ahead as may be kept, the nearest first, after every live one.
    ahead.sort((a, b) => a.dist - b.dist);
    // Never looked at and showing nothing first, then seen, then showing, the farthest first in
    // each: one gives way only as a nearer page is laid in its place (`giveWay`), never to a view
    // that only passes by. A page seen and zoomed away from gave way first, and was read again.
    const rank = ([, , shows, seen]: Laid) => (shows ? 2 : seen ? 1 : 0);
    lit.sort((a, b) => rank(a) - rank(b) || b[0] - a[0]);
    this.#giving = lit;
    this.#queue = candidates.concat(ahead.slice(0, this.#max));
    this.#nearest = true;
  }

  get isEmpty(): boolean {
    return this.#queue.length === 0;
  }

  /** The next page to lay, and whether it is the nearest of an order just made; null with none. */
  next(): { wanted: Wanted; nearest: boolean } | null {
    const wanted = this.#queue.shift();
    if (!wanted) return null;
    const nearest = this.#nearest;
    this.#nearest = false;
    return { wanted, nearest };
  }

  putBack(wanted: Wanted): void {
    this.#queue.unshift(wanted);
  }

  /** Nothing more is wanted until the order is made again. */
  clear(): void {
    this.#queue = [];
  }

  /** A page whose screen is live in the view. */
  see(frame: HTMLIFrameElement): void {
    this.#seen.add(frame);
  }

  isSeen(frame: HTMLIFrameElement): boolean {
    return this.#seen.has(frame);
  }

  begin(frame: HTMLIFrameElement): void {
    this.#loading.set(frame, performance.now());
  }

  isLoading(frame: HTMLIFrameElement): boolean {
    return this.#loading.has(frame);
  }

  /** A page read over the link has loaded: it says how fast the link is. */
  loaded(frame: HTMLIFrameElement): void {
    const laid = this.#loading.get(frame);
    if (laid === undefined) return;
    this.#loadMs = performance.now() - laid;
    this.#loading.delete(frame);
  }

  /** A page no longer waited for, which says nothing of the link; whether it was. */
  forget(frame: HTMLIFrameElement): boolean {
    return this.#loading.delete(frame);
  }

  /**
   * Whether one more page may be read now: fewer are loading than the link carries at once, one
   * more for the screen nearest the view's middle, which never waits behind two others; or a page
   * loading out of sight gives it the link, to be read again when its screen comes back. A page
   * laid ahead takes no more than the link carries, and the link from none.
   */
  mayLoad(nearest: boolean, ahead: boolean): boolean {
    const now = performance.now();
    let loading = 0;
    for (const at of this.#loading.values()) if (now - at < LOADING_LONG_MS) loading++;
    const atOnce = this.#loadMs < FAST_LOAD_MS ? LOADING_FAST : LOADING_SLOW;
    if (loading < atOnce + (nearest && !ahead ? 1 : 0)) return true;
    if (ahead) return false;
    for (const [, id, shows] of this.#giving) {
      const frame = this.#pages.frameOf(id);
      if (shows || this.#pages.isKept(id)) continue;
      if (frame && this.#loading.has(frame)) {
        this.#pages.takeAway(id);
        return true;
      }
    }
    return false;
  }

  /**
   * Takes away the page that gives its place to one laid `dist` from the view's middle; false with
   * none. A page laid ahead takes the place of one never looked at alone, loaded and farther.
   */
  giveWay(dist: number, ahead: boolean): boolean {
    for (let k = 0; k < this.#giving.length; k++) {
      const [far, id, shows, seen] = this.#giving[k] as Laid;
      if (ahead ? shows || seen || far <= dist : shows && far <= dist) return false;
      const frame = this.#pages.frameOf(id);
      if (!frame || this.#pages.isKept(id)) continue;
      if (ahead && this.#loading.has(frame)) continue;
      this.#giving.splice(k, 1);
      this.#pages.takeAway(id);
      return true;
    }
    return false;
  }
}
