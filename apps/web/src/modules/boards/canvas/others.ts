import { overlaps } from "@app/canvas/geometry/bounds";
import type { Editor } from "@app/canvas/tools/editor";
import { LIVE_LIMITS } from "@app/types/modules/live/limits";
import type { Rect } from "../engine/changes";
import type { PageSnapshot } from "../engine/page-store";
import type { LiveDrag, LivePeerView, LivePoint } from "../engine/presence";

/** How long what another let go stays where it was dropped, the page not yet holding it there. */
const LINGER_MS = 4000;

export interface OthersOptions {
  /** These and all that they hold. */
  readonly withHeld: (ids: readonly string[]) => Iterable<string>;
  /** What this hand holds stays where this hand has it. */
  readonly isMine: (id: string) => boolean;
  /** Something is to be drawn again, with no news from anyone. */
  readonly wake: () => void;
}

/** What this hand moves, as the others draw it: the items at the top of it, all gone one way. */
export function dragOf(
  { board, busy, selection }: Editor,
  { nodes, screens }: PageSnapshot,
  isMine: (id: string) => boolean,
): LiveDrag | null {
  if (!busy || selection.ids.size === 0 || selection.ids.size > LIVE_LIMITS.dragIds) return null;
  const ids: string[] = [];
  let way: { dx: number; dy: number } | null = null;
  for (const { id, x, y, w, h } of board.items(board.roots(selection.ids))) {
    const was = nodes.get(id) ?? screens.get(id);
    // Selected here and moved by another, it is where they have it.
    if (!was || !isMine(id)) continue;
    if (was.w !== w || was.h !== h) return null;
    way ??= { dx: x - was.x, dy: y - was.y };
    if (Math.abs(x - was.x - way.dx) > 0.01 || Math.abs(y - was.y - way.dy) > 0.01) return null;
    ids.push(id);
  }
  if (!way || (way.dx === 0 && way.dy === 0)) return null;
  return { ids, ...way };
}

/** Where another has a thing, and where the page had it when they took it. */
type Held = LivePoint & { readonly from: LivePoint };

/** What the others drag, drawn as it moves (BRD-08): their batch alone writes it, once let go. */
export class Others {
  readonly #options: OthersOptions;
  #peers: ReadonlyMap<string, LivePeerView> = new Map();
  #isDue = false;
  #page: PageSnapshot | null = null;
  #shown: PageSnapshot | null = null;
  #places: ReadonlyMap<string, Held> = new Map();
  /**
   * What was let go, until the page has it elsewhere than where it was taken, or a while passes. The
   * place written is rarely the last one told: held to that one, it stayed a few pixels off, and a
   * hand that took it there wrote it there.
   */
  readonly #left = new Map<string, Held & { readonly until: number }>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: OthersOptions) {
    this.#options = options;
  }

  close(): void {
    clearTimeout(this.#timer);
  }

  hear(peers: ReadonlyMap<string, LivePeerView>): void {
    this.#peers = peers;
    this.#isDue = true;
  }

  /** All that is in another's hand, or was just let go. */
  get held(): ReadonlySet<string> {
    return new Set(this.#places.keys());
  }

  /** A page, what the others drag of it where they have it: itself when they drag nothing. */
  over(page: PageSnapshot, now: number): PageSnapshot {
    if (!this.#isDue && page === this.#page && this.#shown) return this.#shown;
    this.#isDue = false;
    const places = this.#placesOn(page, now);
    const isSame =
      page === this.#page &&
      places.size === this.#places.size &&
      [...places].every(([id, at]) => isAt(this.#places.get(id), at));
    this.#places = places;
    this.#page = page;
    if (isSame && this.#shown) return this.#shown;
    this.#shown = places.size === 0 ? page : laidOver(page, places);
    return this.#shown;
  }

  #placesOn(page: PageSnapshot, now: number): Map<string, Held> {
    const { withHeld, isMine, wake } = this.#options;
    const places = new Map<string, Held>();
    for (const { pageId, drag } of this.#peers.values()) {
      if (pageId !== page.pageId || !drag) continue;
      for (const id of withHeld(drag.ids)) {
        const stored = page.nodes.get(id) ?? page.screens.get(id);
        if (stored && !isMine(id))
          places.set(id, { x: stored.x + drag.dx, y: stored.y + drag.dy, from: stored });
      }
    }
    for (const [id, at] of this.#places)
      if (!places.has(id) && !this.#left.has(id))
        this.#left.set(id, { ...at, until: now + LINGER_MS });
    for (const [id, at] of this.#left) {
      const stored = page.nodes.get(id) ?? page.screens.get(id);
      if (places.has(id) || !isAt(stored, at.from) || at.until <= now || isMine(id))
        this.#left.delete(id);
      else places.set(id, at);
    }
    clearTimeout(this.#timer);
    if (this.#left.size > 0)
      this.#timer = setTimeout(() => {
        this.#isDue = true;
        wake();
      }, LINGER_MS);
    return places;
  }
}

const isAt = (one: LivePoint | undefined, at: LivePoint) =>
  one !== undefined && Math.abs(one.x - at.x) < 0.01 && Math.abs(one.y - at.y) < 0.01;

function laidOver(page: PageSnapshot, places: ReadonlyMap<string, LivePoint>): PageSnapshot {
  const nodes = new Map(page.nodes);
  const screens = new Map(page.screens);
  for (const [id, { x, y }] of places) {
    const node = nodes.get(id);
    const screen = screens.get(id);
    if (node) nodes.set(id, { ...node, x, y });
    if (screen) screens.set(id, { ...screen, x, y });
  }
  return { ...page, nodes, screens };
}

export interface ArrivalsOptions {
  /** Where a screen is now; none for one the page lost. */
  readonly placeOf: (id: string) => Rect | undefined;
  /** The part of the page in view. */
  readonly view: () => Rect;
  /** Screens came, none of them in view; `null` once one is, or none is left (BRD-36). */
  readonly tell: (ids: ReadonlySet<string> | null) => void;
}

/** The screens a read brings out of view, which the person is offered to go and see. */
export class Arrivals {
  readonly #options: ArrivalsOptions;
  /** Every screen the page ever held: one brought back has not arrived. */
  readonly #known: Set<string>;
  readonly #unseen = new Set<string>();

  constructor(known: Iterable<string>, options: ArrivalsOptions) {
    this.#options = options;
    this.#known = new Set(known);
  }

  came(ids: readonly string[]): void {
    const fresh = ids.filter((id) => !this.#known.has(id));
    for (const id of fresh) this.#known.add(id);
    if (fresh.length === 0 || this.#isInView(fresh)) return;
    for (const id of fresh) this.#unseen.add(id);
    this.#options.tell(new Set(this.#unseen));
  }

  /** The view came to rest, or screens left the page. */
  look(): void {
    if (this.#unseen.size === 0) return;
    const left = [...this.#unseen].filter((id) => this.#options.placeOf(id));
    if (left.length > 0 && !this.#isInView(left)) return;
    this.#unseen.clear();
    this.#options.tell(null);
  }

  isUnseen(id: string): boolean {
    return this.#unseen.has(id);
  }

  #isInView(ids: readonly string[]): boolean {
    const view = this.#options.view();
    return ids.some((id) => {
      const place = this.#options.placeOf(id);
      return place !== undefined && overlaps(place, view);
    });
  }
}
