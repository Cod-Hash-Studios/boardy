import type { Rect } from "../engine/changes";

/** Writes this close together are looked at as one. */
export const GATHER_MS = 450;
/** How long after a gesture of the person's the view is theirs alone. */
export const CALM_MS = 30_000;
/** What was gone to is looked at this long, its way included, before the next. */
const DWELL_MS = 3000;
/** How long what was missed is offered with nothing more written. */
const OFFERED_MS = 12_000;
/** Past this many screens at once, the page changed, not a part of it: a shared part, a new theme. */
const MOST = 12;
/** A screen is well in view with this much of it there, and this large in it at least, by a side. */
const SEEN_SHARE = 0.9;
const SEEN_SIZE = 0.35;
/** Zoomed this far at least, a part of a page is read. */
const READ_ZOOM = 0.6;
/** What is left to a page to be there once the view is on its screen, before its part is looked for again. */
const LAID_MS = 1800;
/** The room left around what is gone to, for its larger side. */
const MARGIN = 0.08;

export interface AgentCameraOptions {
  readonly placeOf: (id: string) => Rect | undefined;
  /**
   * Where what was last written of a long screen stands, once its page says so; `null` where the
   * screen itself is what to look at.
   */
  readonly partOf: (id: string) => Promise<Rect | null> | null;
  readonly zoom: () => number;
  /** The part of the page in view, clear of the bars. */
  readonly view: () => Rect;
  /** Whether the person is at nothing: no selection, no words, no drawing, no one followed. */
  readonly isFree: () => boolean;
  /** Whether they asked for less movement: nothing moves then, the screens' own mark says it. */
  readonly isStill: () => boolean;
  /** Goes to see this part of the page. */
  readonly go: (box: Rect) => void;
  /** Stops on the way, where the view is. */
  readonly stop: () => void;
  /** Whether the person is told of this one otherwise: a screen that arrived (BRD-36). */
  readonly isTold: (id: string) => boolean;
  /** What an agent writes out of view is offered to be followed, or no longer. */
  readonly offer: (isOffered: boolean) => void;
  readonly now?: () => number;
}

/**
 * Where the view goes as an agent writes (BRD-74). The person has it first: any gesture of theirs
 * stops it where it is and keeps it for a while, during which a write out of view is only offered.
 */
export class AgentCamera {
  readonly #options: AgentCameraOptions;
  readonly #now: () => number;
  #isOn = true;
  /** Written since the last look, to be looked at together. */
  readonly #written = new Set<string>();
  /** Written while the view was the person's, out of it. */
  readonly #missed = new Set<string>();
  #gather: ReturnType<typeof setTimeout> | undefined;
  #offered: ReturnType<typeof setTimeout> | undefined;
  #isOffered = false;
  #refine: ReturnType<typeof setTimeout> | undefined;
  #touchedAt = Number.NEGATIVE_INFINITY;
  #wentAt = Number.NEGATIVE_INFINITY;

  constructor(options: AgentCameraOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => performance.now());
  }

  /** Whether the view may go by itself: the person's own choice. */
  set(isOn: boolean): void {
    this.#isOn = isOn;
    if (!isOn) this.#forget();
  }

  /** Whether what is written out of view is this one's to show, or to offer. */
  get isOn(): boolean {
    return this.#isOn && !this.#options.isStill();
  }

  get #mayGo(): boolean {
    return this.#now() - this.#touchedAt >= CALM_MS && this.#options.isFree();
  }

  /** Whether the view is about to go to all these by itself. */
  isGoingTo(ids: ReadonlySet<string>): boolean {
    const isWritten = [...ids].every((id) => this.#written.has(id));
    return this.isOn && isWritten && this.#written.size <= MOST && this.#mayGo;
  }

  wrote(ids: readonly string[]): void {
    if (!this.isOn || ids.length === 0) return;
    for (const id of ids) this.#written.add(id);
    this.#gather ??= setTimeout(() => this.#look(), GATHER_MS);
  }

  /** A gesture of the person's, wherever on the page. */
  touched(): void {
    this.#touchedAt = this.#now();
    clearTimeout(this.#refine);
    this.#options.stop();
  }

  /** The person asked to follow: what they missed first, then what comes. */
  follow(): void {
    this.#touchedAt = Number.NEGATIVE_INFINITY;
    this.#goTo([...this.#missed]);
  }

  /** The view came to rest somewhere. */
  rested(): void {
    if (this.#isOffered && this.#isSeen([...this.#missed])) this.#forget();
  }

  close(): void {
    clearTimeout(this.#gather);
    clearTimeout(this.#offered);
    clearTimeout(this.#refine);
    this.#isOn = false;
  }

  #look(): void {
    this.#gather = undefined;
    const left = this.#wentAt + DWELL_MS - this.#now();
    if (left > 0) {
      this.#gather = setTimeout(() => this.#look(), left);
      return;
    }
    const ids = [...this.#written].filter((id) => this.#options.placeOf(id));
    this.#written.clear();
    if (ids.length === 0 || ids.length > MOST) return;
    const [only] = ids;
    const part = ids.length === 1 && only ? this.#options.partOf(only) : null;
    if (part) void part.then((box) => this.#lookAt(ids, box));
    else this.#lookAt(ids, null);
  }

  #lookAt(ids: readonly string[], part: Rect | null): void {
    if (!this.isOn || (part ? this.#isRead(part) : this.#isSeen(ids))) return;
    if (!this.#mayGo) this.#offer(ids);
    else if (part) this.#leaveFor(part);
    else this.#goTo(ids);
  }

  /** On a long screen whose page was not there yet, its part is looked for once the page is. */
  #refineLater(ids: readonly string[]): void {
    clearTimeout(this.#refine);
    const [only] = ids;
    if (ids.length !== 1 || !only) return;
    this.#refine = setTimeout(() => {
      void this.#options.partOf(only)?.then((part) => {
        const isTheirs = this.#touchedAt > this.#wentAt || !this.#options.isFree();
        if (part && this.isOn && !isTheirs && !this.#isRead(part)) this.#leaveFor(part);
      });
    }, LAID_MS);
  }

  #goTo(ids: readonly string[]): void {
    this.#forget();
    const box = this.#boxOf(ids);
    if (!box) return;
    this.#leaveFor(box);
    this.#refineLater(ids);
  }

  #leaveFor(box: Rect): void {
    this.#forget();
    clearTimeout(this.#refine);
    this.#wentAt = this.#now();
    const margin = Math.max(box.w, box.h) * MARGIN;
    this.#options.go({
      x: box.x - margin,
      y: box.y - margin,
      w: box.w + 2 * margin,
      h: box.h + 2 * margin,
    });
  }

  #offer(ids: readonly string[]): void {
    const untold = ids.filter((id) => !this.#options.isTold(id));
    if (untold.length === 0) return;
    for (const id of untold) this.#missed.add(id);
    clearTimeout(this.#offered);
    this.#offered = setTimeout(() => this.#forget(), OFFERED_MS);
    if (this.#isOffered) return;
    this.#isOffered = true;
    this.#options.offer(true);
  }

  #forget(): void {
    clearTimeout(this.#offered);
    this.#missed.clear();
    if (!this.#isOffered) return;
    this.#isOffered = false;
    this.#options.offer(false);
  }

  #boxOf(ids: readonly string[]): Rect | null {
    const boxes = ids.flatMap((id) => this.#options.placeOf(id) ?? []);
    if (boxes.length === 0) return null;
    const x = Math.min(...boxes.map((box) => box.x));
    const y = Math.min(...boxes.map((box) => box.y));
    return {
      x,
      y,
      w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
      h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
    };
  }

  #isRead(part: Rect): boolean {
    return this.#shareOf(part) >= SEEN_SHARE && this.#options.zoom() >= READ_ZOOM;
  }

  /** Whether they are all there to be seen, large enough to be read. */
  #isSeen(ids: readonly string[]): boolean {
    const box = this.#boxOf(ids);
    if (!box) return true;
    const view = this.#options.view();
    const isLarge = Math.max(box.w / view.w, box.h / view.h) >= SEEN_SIZE;
    return isLarge && this.#shareOf(box) >= SEEN_SHARE;
  }

  /** How much of it is in view. */
  #shareOf(box: Rect): number {
    const view = this.#options.view();
    const within = (from: number, long: number, start: number, room: number) =>
      Math.max(0, Math.min(from + long, start + room) - Math.max(from, start)) / long;
    return within(box.x, box.w, view.x, view.w) * within(box.y, box.h, view.y, view.h);
  }
}
