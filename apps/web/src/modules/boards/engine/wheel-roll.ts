import { toBoard } from "@app/canvas/render/camera";
import type { Rect } from "./changes";
import { covers, type Place } from "./screen-box";
import type { ViewMotion } from "./view-motion";

/** How far the pointer moves, in pixels, before a browser gives the next wheel to what it stands on: Chrome's. */
const ROLL_SLOP_PX = 10;
/**
 * How near the pointer a screen's edge comes, now or this long ahead, before the page a wheel began
 * in goes to wait under it. Half as long lost no wheel at 8,000 pixels a second.
 */
const ROLL_EDGE_PX = 48;
const ROLL_AHEAD_MS = 100;
/**
 * A trackpad's run after the fingers left it slows without a break, over so many spans of so long, to
 * a part of what it was: fingers that slow down and rest, still on it, stop in half that time. Told by
 * spans, since a browser hands two turns as one now and then.
 */
const RUN_SPANS = 4;
const RUN_SPAN_MS = 100;
const RUN_FADE = 2.5;
const RUN_SLACK = 0.9;

/** The page a wheel under way began in: where the pointer stands in the layer, and on the page's board. */
interface Rolling {
  id: string;
  x: number;
  y: number;
  on: { x: number; y: number };
  /** Its screen away from the pointer, or about to be: its still shows there, and it waits under the pointer. */
  isAway: boolean;
}

/** What a wheel under way asks of the pages, and tells of the one it began in. */
interface RolledPages {
  readonly pageOf: (
    id: string,
  ) => { readonly frame: HTMLIFrameElement | null; readonly at: Rect } | undefined;
  /** Its screen leaves the pointer: its still is to show in its place before the page goes. */
  readonly left: (id: string, frame: HTMLIFrameElement) => void;
  /** It is back in its place. */
  readonly returned: (id: string, frame: HTMLIFrameElement) => void;
}

/** The wheel under way over a page, and the page it began in, kept under the pointer to its end. */
export class WheelRoll {
  /** The page the wheel under way began in. */
  #rolling: Rolling | null = null;
  #rollEnd: ReturnType<typeof setTimeout> | undefined;
  /** Its last turns, how long and when. */
  #turns: { at: number; by: number }[] = [];
  readonly #root: HTMLElement;
  readonly #motion: ViewMotion;
  readonly #rollMs: number;
  readonly #pages: RolledPages;

  constructor(root: HTMLElement, motion: ViewMotion, rollMs: number, pages: RolledPages) {
    this.#root = root;
    this.#motion = motion;
    this.#rollMs = rollMs;
    this.#pages = pages;
  }

  /** The screen it began in, or null with no wheel under way. */
  get id(): string | null {
    return this.#rolling?.id ?? null;
  }

  /** Whether a screen's page waits under the pointer, out of its place. */
  isAway(id: string): boolean {
    return this.#rolling?.id === id && this.#rolling.isAway;
  }

  /** The pointer moved over the layer, or left it. */
  point(at: { x: number; y: number } | null): void {
    const from = this.#rolling;
    if (from && (!at || Math.hypot(at.x - from.x, at.y - from.y) > ROLL_SLOP_PX)) this.#roll(null);
  }

  end(): void {
    this.#roll(null);
  }

  /** The view rests: the pointer still on its screen, or the wheel run down, it is over. */
  rest(): void {
    if (this.#rolling && (this.#isRunDown || this.#depthOf(this.#rolling) >= 0)) this.#roll(null);
  }

  /** Whether its last turns are a run that died away: the fingers are off the trackpad. */
  get #isRunDown(): boolean {
    const end = this.#turns.at(-1)?.at ?? 0;
    const spans = Array.from({ length: RUN_SPANS }, () => 0);
    for (const { at, by } of this.#turns) {
      const span = Math.floor((end - at) / RUN_SPAN_MS);
      if (span < RUN_SPANS) spans[span] = (spans[span] ?? 0) + by;
    }
    const [last = 0] = spans;
    const slows = spans.every((by, span) => by > 0 && by >= (spans[span - 1] ?? 0) * RUN_SLACK);
    return slows && (spans.at(-1) ?? 0) >= last * RUN_FADE;
  }

  /** A wheel begins in a page, or the one under way ends: the page it began in is back in its place. */
  #roll(from: Rolling | null): void {
    const was = this.#rolling;
    this.#rolling = from;
    if (!from) clearTimeout(this.#rollEnd);
    const frame = was?.isAway ? this.#pages.pageOf(was.id)?.frame : null;
    if (!was || !frame) return;
    const opacity = frame.dataset.shown ? "1" : "0";
    Object.assign(frame.style, { translate: "", zIndex: "", pointerEvents: "", opacity });
    this.#pages.returned(was.id, frame);
  }

  /**
   * Chromium drops the rest of a wheel, and gives it to no one, once the page it began in has a
   * process of its own and no longer stands under the pointer: a scroll from over a page moved the
   * board by a fifth of what it does from its ground. So while its screen is away from the pointer,
   * that page waits under it, below every other page, where it takes no press; the canvas first
   * draws its still in its place. It is not seen there: the canvas is clear over the board's ground,
   * where a second copy of the screen followed the pointer. Nor is it wholly transparent, which the
   * compositor leaves out, and with it the wheel.
   */
  follow(): void {
    const from = this.#rolling;
    const frame = from && this.#pages.pageOf(from.id)?.frame;
    if (!from || !frame) return;
    // Judged where the pointer goes on the board, never by how fast the view does: each zoom about the
    // pointer took the page under it away, and showed its still, less sharp, until the view rested.
    const ahead = this.#depthOf(from, this.#motion.aheadOf(from, ROLL_AHEAD_MS));
    if (Math.min(this.#depthOf(from), ahead) >= ROLL_EDGE_PX) {
      if (from.isAway) this.#roll({ ...from, on: this.#onBoard(from), isAway: false });
      return;
    }
    if (!from.isAway) {
      from.isAway = true;
      this.#pages.left(from.id, frame);
      return;
    }
    const at = this.#onBoard(from);
    const translate = `${at.x - from.on.x}px ${at.y - from.on.y}px`;
    Object.assign(frame.style, {
      translate,
      zIndex: "-1",
      pointerEvents: "none",
      opacity: "0.001",
    });
  }

  /** The point of the board under a point of the layer. */
  #onBoard(at: { x: number; y: number }): { x: number; y: number } {
    return toBoard(this.#motion.camera, at);
  }

  /**
   * How far inside its screen the pointer of a wheel under way stands, or another point of the board,
   * in pixels; below 0, out of it.
   */
  #depthOf(from: Rolling, at = this.#onBoard(from)): number {
    const { x, y, w, h } = this.#pages.pageOf(from.id)?.at ?? { x: at.x, y: at.y, w: -1, h: -1 };
    return Math.min(at.x - x, x + w - at.x, at.y - y, y + h - at.y) * this.#motion.zoom;
  }

  /**
   * Where a turn of a wheel told by a page is played, `by` so many pixels, `null` if it began out of
   * that page. The one in use has the pointer whole: the board sees none of its moves there, and
   * takes each turn's place.
   */
  turn(id: string, by: number, at: Place, page: DOMRect, isUsed: boolean): Place | null {
    const { left, top } = this.#root.getBoundingClientRect();
    let from = this.#rolling;
    if (id !== from?.id) {
      if (!covers(page, at)) return null;
      const point = { x: at.clientX - left, y: at.clientY - top };
      from = { ...point, id, on: this.#onBoard(point), isAway: false };
      this.#roll(from);
      this.#turns = [];
    }
    const now = performance.now();
    this.#turns = this.#turns.filter((one) => now - one.at < RUN_SPANS * RUN_SPAN_MS * 2);
    this.#turns.push({ at: now, by });
    clearTimeout(this.#rollEnd);
    this.#rollEnd = setTimeout(() => this.#roll(null), this.#rollMs);
    return isUsed ? at : { clientX: left + from.x, clientY: top + from.y };
  }

  dispose(): void {
    clearTimeout(this.#rollEnd);
  }
}
