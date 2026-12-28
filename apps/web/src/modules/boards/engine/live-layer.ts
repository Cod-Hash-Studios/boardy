import { toBoard } from "@app/canvas/render/camera";
import {
  CHANNEL_LIMITS,
  type ScreenCommand,
  type ScreenMessage,
  type StyleValues,
} from "@app/types/modules/screens/channel";
import type { Rect } from "./changes";
import type { Outlined, ScreenElements } from "./element-outlines";
import { type Laid, LayingOrder, LOADING_LONG_MS, type Wanted } from "./laying-order";
import { LIVE_TUNING, type LiveTuning } from "./live-tuning";
import { PageOutlines } from "./page-outlines";
import { type Answer, PageUpdates, versionIn } from "./page-updates";
import { zoomedByBrowser } from "./page-zoom";
import { covers, holds, isAt, type Place, place, type ScreenBox } from "./screen-box";
import { ScreenChannel } from "./screen-channel";
import { ScreenMarks, type WarningMarks } from "./screen-marks";
import { ShellFrames, type ShellSource } from "./shell-frames";
import { UseControl, type UseLabels } from "./use-control";
import { type LiveView, ViewMotion } from "./view-motion";
import { WheelRoll } from "./wheel-roll";

/** How long a page has to say where one of its elements stands. */
const LOCATED_MS = 700;

/** What the canvas over the pages is told: it opens where they show (decision 0034). */
export interface CanvasOver {
  /** The pages that can be seen, each time they change: until then it draws their stills. */
  open(ids: ReadonlySet<string>): void;
  /** The screens an agent just wrote, whose names it follows with the agent's mark. */
  mark(ids: readonly string[]): void;
}

/** What the live layer tells the board. */
interface Listeners {
  /** A page's message, well formed and no more (decision 0032): who hears it checks it may ask that. */
  heard: (id: string, message: ScreenMessage) => void;
  /** A page may take the pointer, which may be resting on it. */
  ready: () => void;
  /** The view came to rest: another screen, or another part of it, may stand under the pointer. */
  rested: () => void;
  /** Other elements of a screen under the pointer or selected, of those the board outlines. */
  elements: (id: string, elements: ScreenElements) => void;
}

interface Slot {
  box: HTMLDivElement;
  /** Where it was last laid: a style written again as it was still costs its frame. */
  at: Rect;
  frame: HTMLIFrameElement | null;
  url: string | null;
}

/** A live page as it is laid: there, and not seen until it has something to show. */
const UNSEEN = "opacity:0";
/** How often, at most, the pointer moving over a view at rest makes the queue again, in milliseconds. */
const POINT_SCAN_MS = 250;

/**
 * Shows a frame laid unseen, see-through: what its page has not painted yet lets the still it stands
 * over show through, the same picture.
 */
function show(frame: HTMLIFrameElement): void {
  frame.dataset.shown = "1";
  frame.style.opacity = "1";
}

export interface LiveLayerOptions {
  readonly urlOf: (screenId: string) => string | null;
  readonly nameOf: (screenId: string) => string;
  /** The still of a page sized by its viewport, which the canvas draws at every zoom in its place. */
  readonly stillOf?: (screenId: string) => string | null;
  /** The page's screens, bottom first, and the view; null before the first is drawn. */
  readonly page: () => { readonly screens: readonly ScreenBox[]; readonly view: LiveView } | null;
  readonly canvas: CanvasOver;
  /** Whether an agent's write is marked (BRD-07). */
  readonly marksAgent?: boolean;
  readonly warnings?: WarningMarks;
  /** What the control that uses a screen in place is called; with none, no control. */
  readonly useLabels?: UseLabels;
  readonly tuning?: LiveTuning;
}

/**
 * The layer of live screens: one DOM layer under the board's canvas, moved in one piece in the frame
 * the canvas is drawn in, so it is never a frame ahead or behind. Close up, it carries each screen's
 * live page in a sandboxed `<iframe>`; far away the canvas draws its still image, and at every size
 * its name and what lies over it.
 * An iframe is laid once the view rests, a few a frame, or one a frame as it glides, never while it
 * zooms or flies, at most `max` at once; and it is shown only once its page has loaded, the still it
 * stands over showing until the page says it has painted, so a screen never turns blank as it goes
 * live. At rest, the pages of the screens nearest the pointer and the view's middle are laid ahead,
 * hidden, however small their screens, so a zoom onto one finds its page read; and as a zoom starts,
 * the page of the screen under the pointer is laid at once. Once laid a page stays laid wherever the
 * view goes, hidden while its screen is too small to be live, and gives way past `max` only to a
 * nearer one, a page never looked at before one seen: read again each time the view came back, a
 * heavy page never ended loading.
 */
export class LiveLayer {
  readonly root: HTMLDivElement;
  readonly #world: HTMLDivElement;
  /**
   * The marks' layer, above the canvas, so a mark's tooltip opens under the pointer; transformed with
   * the world, empty but for marks.
   */
  readonly marks: HTMLDivElement;
  readonly #marksWorld: HTMLDivElement;
  readonly #slots = new Map<string, Slot>();
  /** Where the pointer stands over the layer, in its pixels; null once it left. */
  #pointer: { x: number; y: number } | null = null;
  #pumping = false;
  #live = 0;
  /** How the view moves, and whether it rests. */
  readonly #motion: ViewMotion;
  #lastScan = 0;
  /** Which page is laid next, and which gives way. */
  readonly #order: LayingOrder;
  /** What stands around the screens: warnings, an agent's mark, the size of the one selected. */
  readonly #around: ScreenMarks;
  /** The frames whose page is written from the machine. */
  readonly #shells: ShellFrames;
  /** The files written since a page was laid, and the changes it made itself. */
  readonly #updates: PageUpdates;
  /** The wheel under way over a page. */
  readonly #roll: WheelRoll;
  /** What is outlined of the screens' pages (BRD-50). */
  readonly #outlines: PageOutlines;

  readonly #options: LiveLayerOptions;
  readonly #tuning: LiveTuning;
  /** What lets the screen in use go. */
  readonly #control: UseControl;
  #used: string | null = null;
  /** The screen whose words are being typed (BRD-50): it keeps the pointer until they are kept. */
  #editingIn: string | null = null;
  /** The screen one of whose elements is selected, which a press elsewhere lets go. */
  #picked: string | null = null;
  /**
   * The pages that said they are ready: only one of them takes the pointer at a glance, and only
   * one of them, loaded, is shown.
   */
  readonly #ready = new WeakSet<HTMLIFrameElement>();
  /** The frames whose page has loaded, whatever it loaded: a screen, or a refusal. */
  readonly #loaded = new WeakSet<HTMLIFrameElement>();
  /** The channel to each frame laid, whichever documents follow each other in it. */
  readonly #channels = new WeakMap<HTMLIFrameElement, ScreenChannel>();
  /** The screens whose page went past a bound of its channel: their still, until written again. */
  readonly #shut = new Set<string>();
  #listeners: Listeners | null = null;
  /** Where the pointer was in the window as its screen was glanced. */
  #glancedFrom: { x: number; y: number } | null = null;

  constructor(options: LiveLayerOptions) {
    this.#options = options;
    this.#tuning = options.tuning ?? LIVE_TUNING;
    this.root = document.createElement("div");
    this.root.dataset.boardLayer = "live";
    this.root.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none";
    this.#world = document.createElement("div");
    this.#world.style.cssText =
      "position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0";
    this.root.append(this.#world);
    this.marks = document.createElement("div");
    this.marks.dataset.boardLayer = "marks";
    this.marks.style.cssText =
      "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:3";
    this.#marksWorld = document.createElement("div");
    this.#marksWorld.style.cssText = this.#world.style.cssText;
    this.marks.append(this.#marksWorld);
    this.#motion = new ViewMotion(this.#tuning.settleMs, () => this.#rest());
    this.#order = new LayingOrder(this.#tuning.max, {
      frameOf: (id) => this.#slots.get(id)?.frame,
      isKept: (id) => this.#isKept(id),
      takeAway: (id) => {
        const slot = this.#slots.get(id);
        if (slot) this.#off(slot);
      },
    });
    this.#shells = new ShellFrames(this.root, this.#motion, {
      showsAtRest: (id) => this.#showsAtRest(id),
      unwritten: (frame, id) => this.#toAddress(frame, id),
      look: () => this.scan(),
    });
    this.#updates = new PageUpdates(
      (id) => this.#editingIn === id,
      (id, answer) => this.#updateEnds(id, answer),
    );
    this.#roll = new WheelRoll(this.root, this.#motion, this.#tuning.rollMs, {
      pageOf: (id) => this.#slots.get(id),
      left: (id, frame) => {
        this.#leave(id);
        this.#ground(id, frame, false);
        this.#tellOpen();
      },
      returned: (id, frame) => this.#ground(id, frame, this.#seenNow.has(id), true),
    });
    this.#control = new UseControl(this.marks, this.#marksWorld, options.useLabels, () =>
      this.stopUse(),
    );
    this.#outlines = new PageOutlines(
      this.#marksWorld,
      (id) => {
        const frame = this.#slots.get(id)?.frame;
        return !frame || frame.style.visibility === "hidden" ? null : this.#boxOf(id);
      },
      (id, elements) => this.#listeners?.elements(id, elements),
    );
    this.#around = new ScreenMarks(this.#marksWorld, options.warnings, (ids) =>
      options.canvas.mark(ids),
    );
  }

  #urlOf(id: string): string | null {
    return this.#shut.has(id) ? null : this.#options.urlOf(id);
  }

  #stillOf(id: string): string | null {
    return this.#options.stillOf?.(id) ?? null;
  }

  #boxOf(id: string): ScreenBox | null {
    return this.#options.page()?.screens.find((one) => one.id === id) ?? null;
  }

  /** What is selected: one screen alone shows its size under it (`w × h`, the page's units). */
  select(ids: readonly string[]): void {
    const one = ids.length === 1 && ids[0] !== undefined ? this.#boxOf(ids[0]) : null;
    this.#around.select(one);
    this.#showUse();
  }

  /**
   * Where the pointer stands over the layer, in its pixels, or null once it left: the pages laid
   * ahead follow it at rest, looked at again a few times a second, and a zoom lays the page under it.
   * One that holds something looks at that: no page is laid for what it passes over.
   */
  point(at: { x: number; y: number } | null, isHolding = false): void {
    this.#pointer = at;
    this.#roll.point(at);
    if (
      at &&
      !isHolding &&
      this.#motion.isResting &&
      performance.now() - this.#lastScan > POINT_SCAN_MS
    )
      this.scan();
  }

  /** No page has the wheel under way: the one it began in is back in its place. */
  endRoll(): void {
    this.#roll.end();
  }

  /** The pointer moves in the page it was handed to, where the board hears none of it. */
  #moved(id: string): void {
    if (id === this.#glanced && id !== this.#roll.id) this.#roll.end();
  }

  /**
   * Whether a hand is at something on the board: the pages asked for meanwhile are laid once it lets
   * go, since one document laid costs its gesture a frame.
   */
  hold(isHeld: boolean): void {
    this.#motion.hold(isHeld);
  }

  /** In the frame the canvas is drawn in: the camera first, then the screens that moved. */
  sync(view: LiveView, screens: readonly ScreenBox[], isMoved: boolean): void {
    const { x, y, zoom } = view;
    const now = performance.now();
    this.#close();
    if (!this.#motion.isAt(view)) {
      const { wasMoving, isZoomed, startsZoom } = this.#motion.move(view, now);
      // Its own layer of the compositor while the view moves, close up too: moved, not drawn again.
      if (wasMoving) this.#world.style.willChange = "transform";
      if (isZoomed) {
        this.#world.style.setProperty("--inv", String(1 / zoom));
        this.#marksWorld.style.setProperty("--inv", String(1 / zoom));
        if (startsZoom) {
          this.#world.style.willChange = "transform";
          this.#layPointed(view, screens);
        }
      }
      this.#world.style.transform = `translate(${-x * zoom}px,${-y * zoom}px) scale(${zoom})`;
      this.#marksWorld.style.transform = this.#world.style.transform;
      if (isZoomed) this.#tellScale();
      this.#motion.arm();
      if (now - this.#lastScan > 90) this.scan();
    }
    if (isMoved) {
      if (this.#slots.size)
        for (const e of screens) {
          const slot = this.#slots.get(e.id);
          if (!slot || isAt(slot.at, e)) continue;
          slot.at = e;
          place(slot.box, e);
          this.#around.follow(e);
          this.#outlines.follow(e.id);
          if (e.id === this.#used) this.#control.follow(e);
        }
      this.#motion.arm();
    }
    this.#roll.follow();
  }

  /** The view came to rest, a hand at something on the board or not. */
  #rest(): void {
    this.#world.style.willChange = "";
    if (this.#motion.isHeld) return;
    this.#shells.rest();
    this.scan();
    // The pointer on its screen still, near its edge or not, the page a wheel began in has its place
    // back to take it: once the scan has kept it, which hides one too small to show its page.
    this.#roll.rest();
    this.#listeners?.rested();
  }

  /**
   * Shows a frame whose page has loaded, or a person acts in, and never another: a page shown by
   * the clock while it still read its pictures stood blank over a still that was right, ten seconds
   * on a slow link (measured 12/12/2026).
   */
  #reveal(id: string, frame: HTMLIFrameElement): void {
    show(frame);
    frame.dataset.loaded = "1";
    this.#ground(id, frame, id === this.#used || this.#seenNow.has(id));
  }

  /** The pages in the view asked to say that they have painted (`paint`), by the number asked. */
  readonly #paints = new WeakMap<HTMLIFrameElement, number>();

  /**
   * Asks a page shown and in the view to say that it has painted, and takes back the ground of one
   * that leaves it. A browser paints no page hidden, out of the view or in a tab behind another, and
   * none is known from here to have painted: given its ground by the clock, a page slow to paint
   * stood blank over a still that was right, for seconds (seen in production). `stayed`: back from
   * under the pointer (`WheelRoll`), it never left the view, and has all it shows.
   */
  #ground(id: string, frame: HTMLIFrameElement, seen: boolean, stayed = false): void {
    if (!seen || this.#roll.isAway(id)) {
      this.#paints.delete(frame);
      delete frame.dataset.painted;
      if (this.#open.has(id)) this.#closing.set(frame, this.#closing.get(frame) ?? "shown");
      else frame.style.background = "";
    } else if (frame.dataset.loaded && !this.#paints.has(frame)) {
      this.#paints.set(frame, ++this.#asked);
      const whole = !this.#isActedIn(id);
      this.#tell(frame, { type: "paint", n: this.#asked, whole, stayed });
    }
  }

  /** Whether a person uses a screen's page, or types in it: it is seen without what it still loads. */
  #isActedIn(id: string): boolean {
    return id === this.#used || id === this.#editingIn;
  }

  /** Asks a page anew: its document is another, or a person acts in it from now on. */
  #askAgain(id: string, frame: HTMLIFrameElement): void {
    if (!this.#ready.has(frame)) return;
    this.#paints.delete(frame);
    if (this.#loaded.has(frame) || this.#isActedIn(id)) this.#reveal(id, frame);
  }

  /**
   * A screen's page has painted: it is seen in the place of its still, and of the page before it.
   * Its ground, which a page that sets none needs once it moves, is a page's own
   * default (`Canvas`, white under the light scheme the frame says), as its still was drawn, never
   * the app's, dark under a dark theme, on which a page that sets no ground showed its dark words on
   * a dark one.
   */
  #uncover(id: string, frame: HTMLIFrameElement): void {
    this.#closing.delete(frame);
    frame.style.background = "Canvas";
    frame.dataset.painted = "1";
    this.#leave(id);
    this.#tellOpen();
  }

  /** The page a screen's next one is laid under goes. */
  #leave(id: string): void {
    this.#leaving.get(id)?.remove();
    this.#leaving.delete(id);
  }

  /** What the canvas over the pages was last told is open. */
  #open: ReadonlySet<string> = new Set();
  /**
   * The pages the canvas is still open over, and what becomes of each once it drew their stills
   * again: gone before that, a screen stood blank for a frame, each time a zoom out made it small.
   */
  readonly #closing = new Map<HTMLIFrameElement, "shown" | "hidden" | "removed">();

  /** The canvas has just drawn, over the pages no longer open too. */
  #close(): void {
    for (const [frame, then] of this.#closing) {
      frame.style.background = "";
      if (then === "hidden") frame.style.visibility = "hidden";
      if (then === "removed") frame.remove();
    }
    this.#closing.clear();
  }

  #hide(id: string, frame: HTMLIFrameElement): void {
    if (this.#open.has(id)) this.#closing.set(frame, "hidden");
    else frame.style.visibility = "hidden";
  }

  #unhide(frame: HTMLIFrameElement): void {
    if (this.#closing.has(frame)) this.#closing.set(frame, "shown");
    frame.style.visibility = "";
  }

  /** The pages that can be seen, to the canvas over them: painted, or with the one before still over them. */
  #tellOpen(): void {
    const open = new Set<string>();
    for (const [id, { frame }] of this.#slots)
      if (frame?.dataset.painted || this.#leaving.has(id)) open.add(id);
    if (open.size === this.#open.size && [...open].every((id) => this.#open.has(id))) return;
    this.#open = open;
    this.#options.canvas.open(open);
  }

  /** A frame about to load another document: its still shows again until that one has painted. */
  #cover(id: string, frame: HTMLIFrameElement): void {
    this.#ground(id, frame, false);
    delete frame.dataset.loaded;
    this.#tellOpen();
  }

  /** Whether a screen may have a page laid: sized by its viewport, live, it would grow as one zooms in. */
  #mayLay(id: string): boolean {
    return (id === this.#used || !this.#stillOf(id)) && !!this.#urlOf(id);
  }

  /** The screens whose frame shows in the view, at the last look. */
  #seenNow = new Set<string>();

  /** Lays the marks near the view, and queues the live screens it should hold, nearest first. */
  scan(): void {
    const page = this.#options.page();
    if (!page) return;
    const { screens, view } = page;
    const t = this.#tuning;
    this.#lastScan = performance.now();
    const { x: x0, y: y0, zoom: z } = view;
    const vw = view.width / z;
    const vh = view.height / z;
    const inside = (e: ScreenBox, m: number) =>
      e.x + e.w > x0 - vw * m &&
      e.x < x0 + vw * (1 + m) &&
      e.y + e.h > y0 - vh * m &&
      e.y < y0 + vh * (1 + m);
    const at = this.#pointer && toBoard(view, this.#pointer);
    // How far a screen stands from what a person looks at: the view's middle, or the pointer.
    const distOf = (e: ScreenBox) => {
      const middle = Math.hypot(e.x + e.w / 2 - x0 - vw / 2, e.y + e.h / 2 - y0 - vh / 2);
      if (!at) return middle;
      const dx = Math.max(e.x - at.x, 0, at.x - e.x - e.w);
      const dy = Math.max(e.y - at.y, 0, at.y - e.y - e.h);
      return Math.min(middle, Math.hypot(dx, dy));
    };
    // Pages are laid ahead at rest alone: moving, the link is the screens' the view comes to.
    const resting = this.#motion.isResting;
    const keep = new Set<string>();
    const candidates: Wanted[] = [];
    const ahead: Wanted[] = [];
    const lit: Laid[] = [];
    this.#pointedNow = null;
    this.#seenNow.clear();
    for (const e of screens) {
      // The screen in use stays live wherever the view goes, until it is let go.
      const used = e.id === this.#used;
      let slot = this.#slots.get(e.id);
      // Wide enough on the display and near enough the view to have something around it.
      const near = e.w * z >= t.markPx && inside(e, t.scan);
      // A page laid stays laid wherever the view goes: taken away as its screen left and laid again
      // as it came back, it was read again each time, five times in a few gestures.
      const live = e.w * z >= t.livePx;
      // Under the pointer: the screen looked at, its page laid before any other, whatever its size.
      const pointed = !!at && holds(e, at);
      if (pointed) this.#pointedNow = e.id;
      if (!used && !near && !slot?.frame) {
        // Too small for its marks: its page laid ahead all the same, its slot made as it is laid.
        if ((resting || pointed) && inside(e, t.pre) && this.#mayLay(e.id))
          (pointed ? candidates : ahead).push({
            dist: distOf(e),
            id: e.id,
            ahead: !pointed,
            hidden: true,
            seen: false,
            e,
          });
        continue;
      }
      keep.add(e.id);
      if (!slot) {
        slot = this.#label(e);
        this.#slots.set(e.id, slot);
      }
      this.#around.showWarning(e.id, near || used);
      const dist = distOf(e);
      const shows = live || [this.#glanced, this.#shownUnder, this.#roll.id].includes(e.id);
      const seen = shows && inside(e, 0);
      if (seen) this.#seenNow.add(e.id);
      if (slot.frame && !used) {
        // Too small to be live, its page is hidden and its still shows in its place; but the one
        // the pointer is on, laid whatever its size to be edited (`glance`).
        // Shown mid-gesture too, from what it already holds: the layer is promoted while the view
        // zooms (`sync`), so the page is drawn once and scaled, not drawn again at every frame.
        if (shows) this.#unhide(slot.frame);
        else this.#hide(e.id, slot.frame);
        if (!seen) this.#leave(e.id);
        this.#outlines.follow(e.id);
        this.#ground(e.id, slot.frame, seen);
        if (live && inside(e, 0)) this.#order.see(slot.frame);
        lit.push([dist, e.id, live && inside(e, t.keep), this.#order.isSeen(slot.frame)]);
      } else if (!slot.frame && inside(e, t.pre) && this.#mayLay(e.id)) {
        if (live)
          candidates.push({ dist, id: e.id, ahead: false, hidden: false, seen: inside(e, 0), e });
        else if (resting || pointed)
          (pointed ? candidates : ahead).push({
            dist,
            id: e.id,
            ahead: !pointed,
            hidden: true,
            seen: false,
            e,
          });
      }
    }
    // The screen in use, gone from the page: let go first.
    if (this.#used && !keep.has(this.#used)) this.stopUse();
    for (const [id, slot] of this.#slots)
      if (!keep.has(id)) {
        this.#off(slot);
        this.#around.remove(id);
        slot.box.remove();
        this.#slots.delete(id);
      }
    this.#tellOpen();
    if (this.#shells.isOn) {
      // What is missing of the pages kept on the machine, read in the order they are laid: the one
      // under the pointer and those in view live, nearest first, one each in the view's lane; then
      // the rest of the page nearest first, those too small in view first, read ahead in batches.
      const order: [number, string, boolean][] = [];
      for (const e of screens) {
        const pointed = !!at && holds(e, at);
        const looked = pointed || (inside(e, 0) && e.w * z >= t.livePx);
        order.push([pointed ? -1 : distOf(e), e.id, looked]);
      }
      order.sort((a, b) => a[0] - b[0]);
      this.#shells.want(
        // Moving, the screen under the pointer alone: what passes through the view waits for it to rest.
        order.filter(([dist, , seen]) => (resting ? seen : dist === -1)).map(([, id]) => id),
        order.filter(([, , seen]) => !seen).map(([, id]) => id),
        resting,
      );
    }
    this.#order.make(candidates, ahead, lit);
    if (!this.#order.isEmpty && !this.#pumping) {
      this.#pumping = true;
      requestAnimationFrame(this.#pump);
    }
  }

  #pump = (): void => {
    this.#pumping = false;
    const t = this.#tuning;
    // A few a frame at rest; one a frame as the view glides, so a screen coming into view is laid
    // before the gesture ends; none while it zooms or flies, where a document laid costs the
    // frames it is moving through and stands a moment later out of view, nor under a hand.
    const resting = this.#motion.isResting;
    const { isZooming, isHeld, speed } = this.#motion;
    const glides = !isZooming && !isHeld && speed < t.glide;
    const room = resting ? t.burst : glides ? 1 : 0;
    /** Held back by the pages still loading: the next is laid as one of them ends (`#kick`). */
    let held = !this.#layStale(room, true);
    if (room > 0)
      for (let k = room; k > 0; k--) {
        const next = this.#order.next();
        if (!next) break;
        const { wanted, nearest } = next;
        const { dist, id, ahead, hidden, seen, e } = wanted;
        // Laid ahead at rest alone: the view moves again, the queue is made again as it rests.
        if (ahead && !resting) {
          this.#order.clear();
          break;
        }
        let slot = this.#slots.get(id);
        if (slot?.frame || !this.#mayLay(id)) continue;
        if (this.#shells.awaits(id, ahead || hidden, this.#used === id)) continue;
        // A few pages read at once, the nearest to the view's middle first: read all together,
        // the one a person looks at shared the link with fifteen others.
        if (!this.#order.mayLoad(nearest, ahead)) {
          this.#order.putBack(wanted);
          held = true;
          break;
        }
        // As many as it may hold: a page farther, or one that shows nothing, gives it its place;
        // with none, it and those behind it wait for the view to come nearer.
        if (this.#live >= t.max && !this.#order.giveWay(dist, ahead)) {
          this.#order.clear();
          break;
        }
        if (!slot) {
          slot = this.#label(e);
          this.#slots.set(id, slot);
          this.#around.showWarning(id, false);
        }
        const frame = this.#lay(id, slot);
        if (hidden) frame.style.visibility = "hidden";
        if (seen) this.#order.see(frame);
      }
    if (this.#order.isEmpty && !this.#layStale(room, false)) held = true;
    // What is left waits a frame: for the view to rest, or for the next few.
    if ((!this.#order.isEmpty || this.#stale.size) && !held) {
      this.#pumping = true;
      requestAnimationFrame(this.#pump);
    }
  };

  /**
   * The pages that could not take their file in place, each still showing the one before, and where
   * it is scrolled. A part or a sheet written changes them all at once: they are read again as any
   * page is, a few at a time.
   */
  readonly #stale = new Map<string, { x: number; y: number } | null>();

  /**
   * One of those laid again at once, as the person comes to it: laid later, under their hand, it
   * would take the words typed in it along.
   */
  #freshen(id: string): void {
    const scroll = this.#stale.get(id);
    const slot = this.#slots.get(id);
    if (scroll === undefined || !slot) return;
    this.#stale.delete(id);
    this.#layAgain(slot, id, scroll);
  }

  /** Lays a few of those again, in view or out of it; false when the link carries no more. */
  #layStale(room: number, inView: boolean): boolean {
    let left = room;
    for (const [id, scroll] of this.#stale) {
      if (left <= 0) return true;
      const slot = this.#slots.get(id);
      if (!slot || id === this.#roll.id || this.#seenNow.has(id) !== inView) continue;
      if (!this.#order.mayLoad(false, !inView)) return false;
      this.#stale.delete(id);
      this.#layAgain(slot, id, scroll);
      left--;
    }
    return true;
  }

  /** Lays a screen's page, from its address or from the machine. */
  #lay(id: string, slot: Slot): HTMLIFrameElement {
    const url = this.#urlOf(id) ?? "";
    const frame = this.#frameOf(id, url);
    slot.box.append(frame);
    slot.frame = frame;
    slot.url = url;
    this.#live++;
    return frame;
  }

  /**
   * Lays at once, as a zoom starts, the page of the screen under the pointer, whatever its size:
   * the screen it goes to, read as it goes, before any laid ahead.
   */
  #layPointed(view: LiveView, screens: readonly ScreenBox[]): void {
    if (!this.#pointer) return;
    const at = toBoard(view, this.#pointer);
    const top = screens.findLast((e) => holds(e, at));
    if (!top || !this.#mayLay(top.id) || this.#slots.get(top.id)?.frame) return;
    if (this.#shells.awaits(top.id, false, this.#used === top.id)) return;
    // A page laid ahead, still loading, gives it the link; it is laid whatever the others.
    this.#order.mayLoad(true, false);
    if (this.#live >= this.#tuning.max) this.#order.giveWay(0, false);
    let slot = this.#slots.get(top.id);
    if (!slot) {
      slot = this.#label(top);
      this.#slots.set(top.id, slot);
    }
    const frame = this.#lay(top.id, slot);
    if (top.w * view.zoom < this.#tuning.livePx) frame.style.visibility = "hidden";
  }

  /** The queue looked at again: a page ended loading, or has loaded long enough. */
  #kick(): void {
    if ((!this.#order.isEmpty || this.#stale.size) && !this.#pumping) this.#pump();
  }

  #label(e: ScreenBox): Slot {
    const box = document.createElement("div");
    box.style.position = "absolute";
    box.dataset.screen = e.id;
    place(box, e);
    this.#world.append(box);
    const slot: Slot = { box, at: e, frame: null, url: null };
    this.#around.add(e, box);
    return slot;
  }

  /** A screen's live page, laid unseen and shown once it has loaded. */
  #frameOf(id: string, url: string): HTMLIFrameElement {
    const frame = document.createElement("iframe");
    // Scripts alone, on the screens' own origin made opaque: no cookie, no storage, no form sent,
    // no top navigation, no popup.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("loading", "eager");
    frame.toggleAttribute("inert", !this.#isInHand(id));
    frame.title = this.#options.nameOf(id);
    // Its colour scheme said as a page's own default: under a dark app the browser would
    // otherwise back the frame in white before its page has painted.
    frame.style.cssText = `position:absolute;inset:0;width:100%;height:100%;border:0;color-scheme:light;${UNSEEN}`;
    // Shown once its page has loaded and said it is there (`boardy:ready`, the script served
    // with every screen): an address no longer served, a refusal or a failure loads too, says
    // nothing, and would stand blank over the still.
    frame.addEventListener("load", () => {
      this.#loaded.add(frame);
      if (this.#ready.has(frame)) this.#reveal(id, frame);
      // Its first load says how fast the link is, and lets the next page be read.
      if (!this.#order.isLoading(frame)) return;
      // A shell loaded is no page yet: it counts as loading until its page is written (`ready`),
      // as a page read over the link does, so pages are laid from the machine no faster than written.
      if (this.#shells.has(frame)) return;
      this.#order.loaded(frame);
      this.#kick();
    });
    this.#order.begin(frame);
    // One that takes long holds the others back no more.
    setTimeout(() => this.#kick(), LOADING_LONG_MS);
    frame.src = this.#source(frame, id, url);
    return frame;
  }

  /**
   * Uses the screen under a double press in place, where it is large enough to be used: answers
   * whether it took it.
   */
  use(id: string): boolean {
    if (!this.#options.useLabels || !this.#slots.has(id) || !this.#urlOf(id)) return false;
    if (this.#used && this.#used !== id) this.stopUse();
    if (!this.#used) this.#startUse(id);
    return this.#used === id;
  }

  /** The screen in use in place, or null. */
  get used(): string | null {
    return this.#used;
  }

  takeShells(source: ShellSource | null): void {
    this.#shells.take(source);
  }

  listen(listeners: Listeners): void {
    this.#listeners = listeners;
  }

  /**
   * What a frame posted to the window: its shell's words, or its page's that it is ready, which gives
   * it a port of its own. A frame the layer did not lay is not heard, and all it posts is counted.
   */
  said(event: MessageEvent): void {
    const id = this.#screenOf(event.source);
    const frame = id ? this.#slots.get(id)?.frame : null;
    if (!id || !frame?.contentWindow) return;
    let channel = this.#channels.get(frame);
    if (!channel) {
      channel = new ScreenChannel(
        (message) => {
          if (message.type === "updated") this.#updates.updated(id, message);
          else if (message.type === "painted") this.#painted(id, message.n);
          else if (message.type === "moved") this.#moved(id);
          else this.#listeners?.heard(id, message);
        },
        () => this.#shutOut(id),
      );
      this.#channels.set(frame, channel);
    }
    if (!channel.admits()) return;
    // One laid again still counts for its screen, and is heard no more.
    if (event.source !== frame.contentWindow || this.#shells.said(event)) return;
    if ((event.data as { type?: unknown } | null)?.type !== "boardy:ready") return;
    channel.open(frame.contentWindow);
    this.ready(id);
    this.#listeners?.ready();
  }

  #tell(frame: HTMLIFrameElement | null | undefined, command: ScreenCommand): void {
    if (frame) this.#channels.get(frame)?.tell(command);
  }

  /** A page past a bound of its channel: taken away, its still in its place until it is written again. */
  #shutOut(id: string): void {
    this.#shut.add(id);
    if (this.#editingIn === id) this.editingIn(null);
    if (this.#picked === id) this.#picked = null;
    if (this.#glanced === id) this.glance(null);
    if (this.#used === id) this.stopUse();
    const slot = this.#slots.get(id);
    const frame = slot?.frame;
    if (slot) this.#off(slot);
    // At once, a blank frame or not: it is taken away for what it does.
    frame?.remove();
  }

  /** A frame about to load another document, whose script guards nothing before it has run: the pointer waits for `ready`. */
  #unready(slot: Slot, frame: HTMLIFrameElement): void {
    const id = slot.box.dataset.screen ?? "";
    this.#ready.delete(frame);
    this.#loaded.delete(frame);
    this.#dropUpdate(id);
    // Its channel is kept: the next document has what is left of its allowance.
    this.#channels.get(frame)?.close();
    this.#outlines.unhover(id);
    // Nobody let go of what is selected: the next document is asked for it, and draws it again.
    this.#outlines.hideSelected(id);
    const { sha256, selected } = this.#outlines.of(id) ?? {};
    if (sha256 && selected?.length) this.#asking ??= { id, sha256, at: selected };
    slot.box.style.pointerEvents = "";
  }

  /** The screen under the pointer at the last look, the topmost. */
  #pointedNow: string | null = null;

  /**
   * Whether a screen's page is written at the view's first pause: the one under the pointer,
   * glanced or in use. The others wait for the view to have rested `AHEAD_WRITE_REST_MS`: a pause
   * of 70 ms inside a gesture is no rest, and each page written there slowed the next frames.
   */
  #showsAtRest(id: string): boolean {
    return (
      id === this.#pointedNow ||
      id === this.#glanced ||
      id === this.#shownUnder ||
      id === this.#used
    );
  }

  /** A frame laid from the shell, laid again from its address. */
  #toAddress(frame: HTMLIFrameElement, id: string): void {
    const url = this.#urlOf(id);
    const slot = this.#slots.get(id);
    if (!url || slot?.frame !== frame) return;
    this.#unready(slot, frame);
    this.#cover(id, frame);
    frame.src = url;
    slot.url = url;
  }

  /** A page whose package is now on the machine: laid at the next look, from the shell. */
  packageReady(): void {
    this.scan();
  }

  /** Where a screen's frame is laid from: the shell when its page is on the machine, else its address. */
  #source(frame: HTMLIFrameElement, id: string, url: string): string {
    // A screen used in place, or changed by its own page, stays on its address.
    const editing = this.#used === id || this.#updates.ownUpTo(id) > 0;
    return this.#shells.source(frame, id, url, editing);
  }

  /** The live screen the pointer is over, at a glance: its page takes the pointer, not the keyboard. */
  #glanced: string | null = null;
  /** The page glanced keeps the pointer for the words typed in it alone: it is another's by now. */
  #isTypedApart = false;
  /** The screen too small to be live whose page laid ahead is shown under the pointer, not yet glanced. */
  #shownUnder: string | null = null;

  /**
   * Gives the pointer to a live screen's page while the pointer is over it, so its hovers and its
   * animations play, or takes it back (`null`). Its page hands the board its presses and its wheels
   * (`LINK_SCRIPT`'s glance), so a press still selects and drags the screen, and a wheel still moves
   * the board. A screen in use keeps the pointer its own way.
   */
  glance(id: string | null, edit = false, from: { x: number; y: number } | null = null): void {
    // The page zoomed by the browser: the board keeps every pinch, so one zooming out reaches it.
    if (zoomedByBrowser()) id = null;
    if (id === this.#glanced) {
      this.#isTypedApart = false;
      if (!id) this.#shownUnder = null;
      // The view moved under the pointer: the page is told what part of it stands there now.
      const page = id ? this.#slots.get(id)?.frame : null;
      if (from && page) {
        this.#glancedFrom = from;
        this.#tellGlance(page);
      }
      return;
    }
    // Words being typed keep their screen's pointer, wherever the pointer goes meanwhile: its page,
    // which says so itself, hands the board nothing from there.
    if (this.#editingIn && this.#editingIn === this.#glanced) {
      this.#isTypedApart = true;
      return;
    }
    this.#isTypedApart = false;
    const was = this.#glanced ? this.#slots.get(this.#glanced) : undefined;
    if (this.#glanced) this.#outlines.unhover(this.#glanced);
    if (was && this.#glanced !== this.#used) {
      was.box.style.pointerEvents = "";
      // Its page drops the outline of what the pointer was over.
      this.#tell(was.frame, { type: "glance", on: false });
    }
    this.#glanced = null;
    this.#shownUnder = null;
    this.#setApart();
    if (!id || this.#used) return;
    const slot = this.#slots.get(id);
    if (!slot) return;
    this.#freshen(id);
    // Not laid yet, the view moving, out of its count, or sized by its viewport and shown by its
    // still: laid now, its page to edit (BRD-50).
    if (!slot.frame && this.#options.useLabels?.editable && this.#urlOf(id)) this.#lay(id, slot);
    // A page not ready, still loading or failed to load, would swallow the pointer: the canvas keeps it.
    if (!slot.frame || !this.#ready.has(slot.frame)) return;
    // Laid ahead, hidden, its screen too small to be live: handed the pointer as it turned visible,
    // a press fell through to no one. Shown to who may change it, as a page laid as the pointer came
    // is, and handed the pointer at a later move; who reads sees its still, the canvas keeping it.
    if (slot.frame.style.visibility === "hidden" || this.#closing.get(slot.frame) === "hidden") {
      if (this.#options.useLabels?.editable) {
        this.#unhide(slot.frame);
        this.#shownUnder = id;
      }
      return;
    }
    slot.box.style.pointerEvents = "auto";
    this.#glanced = id;
    this.#setApart();
    this.#editing = edit;
    this.#glancedFrom = from;
    this.#tellGlance(slot.frame);
  }

  /** Whether a person's hand is in a screen's page: the pointer, an element selected, words typed. */
  #isInHand(id: string): boolean {
    return [this.#used, this.#glanced, this.#picked, this.#editingIn].includes(id);
  }

  /** Whether a screen's page must stay as it is: a hand in it, or the wheel under way begun in it. */
  #isKept(id: string): boolean {
    return id === this.#roll.id || this.#isInHand(id);
  }

  /**
   * Every page no hand is in is out of the keyboard's and a screen reader's reach: a board shows
   * dozens of them, each with its own links and fields.
   */
  #setApart(): void {
    for (const [id, { frame }] of this.#slots) frame?.toggleAttribute("inert", !this.#isInHand(id));
  }

  /** Whether an element is the frame of the page that has the pointer. */
  glances(target: EventTarget | null): boolean {
    return !!this.#glanced && this.#slots.get(this.#glanced)?.frame === target;
  }

  /** Whether the pointer, as the board last saw it, stands on a screen's page. */
  #under(id: string): boolean {
    const page = this.#slots.get(id)?.frame?.getBoundingClientRect();
    if (!page || !this.#pointer) return false;
    const box = this.root.getBoundingClientRect();
    const { x, y } = this.#pointer;
    return covers(page, { clientX: box.left + x, clientY: box.top + y });
  }

  /** Whether the page glanced is edited, by the tool that selects, or only played. */
  #editing = false;

  /** Whether the person pressed since the last press a page handed the board, as the browser says. */
  #pressed = false;

  /** Whether the last press a page handed the board was the person's. */
  get pressed(): boolean {
    return this.#pressed;
  }

  #tellGlance(frame: HTMLIFrameElement): void {
    this.#tell(frame, { type: "scale", scale: this.#motion.zoom });
    const from = this.#glancedFrom;
    let at: { x: number; y: number } | null = null;
    if (from) {
      const box = frame.getBoundingClientRect();
      const scale = frame.offsetWidth > 0 ? box.width / frame.offsetWidth : 1;
      at = { x: (from.x - box.left) / scale, y: (from.y - box.top) / scale };
    }
    this.#tell(frame, { type: "glance", on: true, edit: this.#editing, at });
  }

  /** The board's zoom to the pages that outline something: they count in the window's pixels. */
  #tellScale(): void {
    for (const id of new Set([this.#glanced, this.#picked]))
      if (id) this.#tell(this.#slots.get(id)?.frame, { type: "scale", scale: this.#motion.zoom });
  }

  /**
   * Where a point of a screen's page stands in the window, for a gesture the page hands the board:
   * `null` unless the board handed that page the pointer, at a glance, or in use for its wheel, which
   * hands on what it cannot take itself. A press or a menu is played only where the browser would give
   * it to that page: named anywhere else, it would act on what stands there. A press the board played
   * (`held`) is heard to its end, wherever it goes, and though a wheel took the glance back meanwhile;
   * but it moves nothing until the browser says the person pressed, which no page can. A wheel is
   * heard from the page the pointer stands on, then, as the view moves, from the one it began in
   * alone, until the pointer moves or a while passes: its first turn takes the glance back and moves
   * the view, and the browser gives the rest of the gesture to the page it began in, wherever that
   * one went. All of it is played where it began, never where that page says it went on: it would
   * have the pointer handed to a page it does not stand on.
   */
  handedAt(
    id: string,
    message: { type: string; x: number; y: number; dx?: number; dy?: number },
    held = false,
  ): Place | null {
    const { type } = message;
    const ending = held && (type === "move" || type === "release");
    const isWheel = type === "wheel";
    const from = this.#roll.id;
    const rolls = isWheel && (id === this.#used || (from ? id === from : this.#under(id)));
    // Handed the pointer as it passes under it, a page has none of the wheel that moves the view.
    const isPassing = isWheel && !!from && this.#motion.isMoving;
    if (!rolls && !ending && (isPassing || !this.#has(id))) return null;
    if (type === "press") this.#pressed = false;
    this.#pressed ||= navigator.userActivation.isActive;
    if (type === "move" && !this.#pressed) return null;
    const frame = this.#slots.get(id)?.frame;
    if (!frame) return null;
    const box = frame.getBoundingClientRect();
    const scale = frame.offsetWidth > 0 ? box.width / frame.offsetWidth : 1;
    const at = { clientX: box.left + message.x * scale, clientY: box.top + message.y * scale };
    const { dx = 0, dy = 0 } = message;
    if (isWheel) return this.#roll.turn(id, Math.hypot(dx, dy), at, box, id === this.#used);
    const starts = type === "press" || type === "menu";
    return starts && !this.takes(id, at) ? null : at;
  }

  /** Whether the page handed the pointer is this one, and the browser would give it a press there. */
  takes(id: string, { clientX, clientY }: Place): boolean {
    const frame = this.#slots.get(id)?.frame;
    return this.#has(id) && !!frame && document.elementFromPoint(clientX, clientY) === frame;
  }

  #has(id: string): boolean {
    return id === this.#glanced && !this.#isTypedApart;
  }

  /**
   * Whether a screen's page is in edit, which it is never believed on: the board handed it the
   * pointer to edit, or it is the one selected in since and has the keyboard, or its words are being
   * typed. An edit, a selection or a key from any other page is not heard, nor from one pressed away
   * from anything but its words: saying it still types, it would hold the pointer for good. One the
   * pointer is only over is heard once the person pressed, as the browser says and no page can: it
   * would rewrite its own file under a pointer passing by.
   */
  inEdit(id: string, message?: ScreenMessage): boolean {
    const words = message?.type === "edits" || (message?.type === "editing" && !message.on);
    if (message && !words && this.#keeping !== undefined && this.#editingIn === id) return false;
    return (
      (this.#glanced === id && this.#editing && (!message || navigator.userActivation.isActive)) ||
      (this.#picked === id && !this.#pickedHere && this.hasKeyboard(id)) ||
      this.#editingIn === id ||
      // The words of a change refused, sent again against the file written meanwhile.
      (message?.type === "edits" && this.#updates.isOwed(id))
    );
  }

  /** Whether a press on this target is the used screen's own, or its control's. */
  holds(target: EventTarget | null): boolean {
    return target instanceof Node && this.#control.holds(target);
  }

  #showUse(): void {
    const id = this.#used;
    const slot = id ? this.#slots.get(id) : undefined;
    const e = id ? this.#boxOf(id) : null;
    if (!id || !slot || !e || !this.#urlOf(id)) this.#control.hide();
    else this.#control.show(e, this.#around.isWarned(id));
  }

  /** The screen whose page a message comes from, if any. */
  #screenOf(source: MessageEventSource | null): string | null {
    if (source === null) return null;
    for (const [id, slot] of this.#slots) if (slot.frame?.contentWindow === source) return id;
    for (const [id, before] of this.#leaving) if (before.contentWindow === source) return id;
    return null;
  }

  /** The screen whose page is handed the pointer at a glance. */
  get glanced(): string | null {
    return this.#glanced;
  }

  /** A screen's page said it is ready: it may take the pointer at a glance. */
  ready(id: string): void {
    const slot = this.#slots.get(id);
    const frame = slot?.frame;
    if (!slot || !frame) return;
    this.#ready.add(frame);
    this.#askAgain(id, frame);
    // Read again while glanced or in use: its pointer handed back now its page guards its pinches.
    if (this.#glanced === id || this.#used === id) slot.box.style.pointerEvents = "auto";
    // Written by the shell, its frame's load was the shell's own.
    if (this.#shells.has(frame) && this.#order.forget(frame)) this.#kick();
    // Its port is new: what the document before knew is told again.
    if (this.#used === id) this.#tell(frame, { type: "use", on: true });
    if (this.#glanced === id) this.#tellGlance(frame);
    const scroll = this.#scrolled.get(frame);
    if (scroll) this.#tell(frame, { type: "scroll", ...scroll });
    this.#askPick(id);
  }

  /** Until when a page pressed away from is waited for, to keep the words typed in it. */
  #keeping: ReturnType<typeof setTimeout> | undefined;

  /** A screen's words being typed, or kept (`null`): while typed, it keeps the pointer. */
  editingIn(id: string | null): void {
    const left = this.#keeping === undefined ? null : this.#editingIn;
    clearTimeout(this.#keeping);
    this.#keeping = undefined;
    this.#editingIn = id;
    this.#setApart();
    const frame = id ? this.#slots.get(id)?.frame : null;
    if (id && frame) this.#askAgain(id, frame);
    // Its words kept or given up, once pressed away from or the pointer gone: it holds it no more.
    if (this.#isTypedApart || (left && left !== id && left === this.#glanced)) this.glance(null);
  }

  /**
   * What a page says is outlined in it, drawn over its own screen and nowhere else: under the pointer
   * for the page handed it to edit, or that the board's panel points in; selected for the one an
   * element was pressed in, or picked in from that panel, until pressed away from.
   */
  outline(id: string, said: Outlined): void {
    const sought = this.#locating;
    if (sought?.id === id && said.sha256 === sought.sha256 && said.at.hover === sought.at) {
      sought.found(said.hover);
      return;
    }
    const isAimed = (this.#glanced === id && this.#editing) || this.#aimedIn === id;
    const isPicked = this.#picked === id || (this.#editingIn === id && this.#keeping === undefined);
    this.#outlines.show(id, said, { isAimed, isPicked });
  }

  /** The screen the board's panel points at an element of, and whether it picked those selected. */
  #aimedIn: string | null = null;
  #pickedHere = false;

  /** The page of a screen, once it listens. */
  #listening(id: string): HTMLIFrameElement | null {
    const frame = this.#slots.get(id)?.frame;
    return frame && this.#ready.has(frame) ? frame : null;
  }

  /**
   * Elements of a screen selected from the board's panel, `none` letting go of them. Its page is given
   * nothing by it: it is in edit once a person pressed in it, as before.
   */
  pick(id: string, sha256: string, at: readonly number[]): void {
    if (at.length === 0) {
      if (this.#picked === id || this.#asking?.id === id) this.unpick();
      return;
    }
    this.#freshen(id);
    this.picked(id);
    this.#asking = { id, sha256, at: at.slice(0, CHANNEL_LIMITS.chosen) };
    this.#askPick(id);
  }

  /**
   * What the panel picked, or was selected in a page laid again since, told again to a page that shows
   * another version of its file, or was not there yet: a page leaves alone the places of a version it
   * does not show.
   */
  #asking: { id: string; sha256: string; at: readonly number[] } | null = null;

  #askPick(id: string): void {
    const page = this.#listening(id);
    if (!page || this.#asking?.id !== id) return;
    const { sha256, at } = this.#asking;
    this.#picked = id;
    this.#pickedHere = true;
    this.#setApart();
    this.#tell(page, { type: "pick", sha256, at });
  }

  /** An element of a screen outlined from the board's panel, as under the pointer. */
  aim(id: string, sha256: string, at: number | null): void {
    if (this.#aimedIn && (at === null || this.#aimedIn !== id)) {
      const was = this.#aimedIn;
      this.#aimedIn = null;
      this.#tell(this.#listening(was), { type: "hover", sha256, at: null });
      this.#outlines.unhover(was);
    }
    const page = this.#listening(id);
    if (at === null || !page) return;
    this.#aimedIn = id;
    this.#tell(page, { type: "hover", sha256, at });
  }

  /** The element of a page asked where it stands, and who waits for it. */
  #locating: {
    id: string;
    sha256: string;
    at: number;
    found: (frame: Rect | null) => void;
  } | null = null;

  /**
   * Where an element of a screen's file stands in its page, in the page's pixels; `null` where the
   * page is not there, shows another version of the file, or does not show the element.
   */
  locate(id: string, sha256: string, at: number): Promise<Rect | null> {
    const page = this.#listening(id);
    if (!page || this.#aimedIn || this.#glanced === id) return Promise.resolve(null);
    this.#locating?.found(null);
    return new Promise((resolve) => {
      const found = (frame: Rect | null) => {
        clearTimeout(late);
        this.#locating = null;
        this.#tell(this.#listening(id), { type: "hover", sha256, at: null });
        resolve(frame);
      };
      const late = setTimeout(() => found(null), LOCATED_MS);
      this.#locating = { id, sha256, at, found };
      this.#tell(page, { type: "hover", sha256, at });
    });
  }

  /** Values laid on elements of a screen's page without being written; with `null`, taken off. */
  preview(id: string, sha256: string, at: readonly number[], values: StyleValues | null): void {
    this.#tell(this.#listening(id), { type: "preview", sha256, at, values });
  }

  /** One of a screen's elements selected in its page: a press elsewhere lets it go. */
  picked(id: string): void {
    const before = this.#picked ?? this.#asking?.id;
    if (before && before !== id) this.unpick();
    this.#picked = id;
    this.#pickedHere = false;
    this.#asking = null;
    this.#setApart();
  }

  /** Whether a screen's page has the keyboard, since a press in it. */
  hasKeyboard(id: string): boolean {
    const frame = this.#slots.get(id)?.frame;
    return frame !== undefined && document.activeElement === frame;
  }

  /** The element selected in a screen's page let go. */
  unpick(): void {
    const typed = this.#editingIn;
    for (const id of new Set([this.#picked, this.#asking?.id, typed]))
      if (id) {
        this.#tell(this.#slots.get(id)?.frame, { type: "unpick" });
        this.#outlines.unselect(id);
      }
    this.#picked = null;
    this.#asking = null;
    this.#setApart();
    if (!typed || this.#keeping !== undefined) return;
    // Its page keeps the words and says so; one that says nothing holds the pointer no longer.
    this.#keeping = setTimeout(() => this.editingIn(null), CHANNEL_LIMITS.answerMs);
  }

  /** A screen changed by its own page, on its way: its page shows it already, no reload. */
  ownEditing(id: string): void {
    this.#updates.ownEditing(id, this.#slots.get(id)?.url ?? null);
  }

  /** How many times a page was asked something it answers by the number asked. */
  #asked = 0;
  /** The pages laid again whose next one has not painted yet: over it until then, in the view alone. */
  readonly #leaving = new Map<string, HTMLIFrameElement>();
  /** Where the page a frame takes the place of was scrolled. */
  readonly #scrolled = new WeakMap<HTMLIFrameElement, { x: number; y: number }>();

  /**
   * A screen's page whose file was written: it takes the file in place, and one that cannot is laid
   * again under itself. `own`: its own change coming back, which it shows already, so it is not laid
   * again for that, unless it moved the places its next changes name; `refused`: its own change was not written.
   */
  #update(slot: Slot, id: string, url: string, { own = false, refused = false } = {}): void {
    const { frame } = slot;
    if (!frame) return;
    if (!this.#ready.has(frame)) {
      if (own) return;
      this.#unready(slot, frame);
      this.#cover(id, frame);
      frame.src = refused ? url : this.#source(frame, id, url);
      slot.url = url;
      return;
    }
    this.#stale.delete(id);
    const isWhole = this.#shells.has(frame);
    const asked = { shown: slot.url, isWhole, own, refused };
    this.#tell(frame, this.#updates.ask(id, ++this.#asked, url, asked));
  }

  #dropUpdate(id: string): void {
    this.#updates.drop(id);
    this.#stale.delete(id);
  }

  /** A page said it has painted: asked since it came in the view, and not before it left it. */
  #painted(id: string, n: number): void {
    const frame = this.#slots.get(id)?.frame;
    if (frame && this.#paints.get(frame) === n) this.#uncover(id, frame);
  }

  /** An update asked of a page has its answer, or is given up on. */
  #updateEnds(id: string, { url, shown, scroll }: Answer): void {
    const slot = this.#slots.get(id);
    this.#stale.delete(id);
    if (!slot) return;
    if (shown) {
      slot.url = url;
      this.#askPick(id);
    } else if (this.#isInHand(id)) this.#layAgain(slot, id, scroll);
    else {
      this.#stale.set(id, scroll);
      this.#kick();
    }
  }

  /** A page laid again: the next one loads under it, and takes its place once it has painted. */
  #layAgain(slot: Slot, id: string, scroll: { x: number; y: number } | null): void {
    const before = slot.frame;
    const url = this.#urlOf(id);
    if (!before || !url) return;
    const keyed = this.hasKeyboard(id);
    this.#unready(slot, before);
    this.#order.forget(before);
    this.#shells.forget(before);
    if (this.#picked === id) this.#picked = null;
    const frame = this.#frameOf(id, url);
    frame.style.visibility = before.style.visibility;
    // One allowance a screen, however many times its page is laid.
    const channel = this.#channels.get(before);
    if (channel) this.#channels.set(frame, channel);
    if (scroll) this.#scrolled.set(frame, scroll);
    before.before(frame);
    // One laid again before it painted leaves at once, the one still over it staying.
    if (this.#leaving.has(id) || !before.dataset.painted) before.remove();
    else {
      before.title = "";
      // The board hears it no more: a press on it would be lost.
      before.toggleAttribute("inert", true);
      this.#leaving.set(id, before);
      // The next one never painted (its address lost, its script broken), its still says more.
      setTimeout(() => {
        if (this.#leaving.get(id) !== before) return;
        this.#leave(id);
        this.#tellOpen();
      }, LOADING_LONG_MS);
    }
    slot.frame = frame;
    slot.url = url;
    if (keyed) frame.focus({ preventScroll: true });
  }

  /**
   * A screen's change by its own page written, its file's new SHA-256 handed to the page for its next
   * change; or refused (`null`): the page takes the file as it stands, and sends the words of that
   * change again if another wrote the file meanwhile.
   */
  ownEdited(id: string, sha256: string | null): void {
    this.#updates.arrived(id);
    const slot = this.#slots.get(id);
    if (!slot?.frame) return;
    if (sha256) {
      this.#updates.written(id);
      this.#tell(slot.frame, { type: "sha", sha256 });
      return;
    }
    this.#updates.refused(id);
    const url = this.#urlOf(id);
    if (url) this.#update(slot, id, url, { refused: true });
  }

  /**
   * A screen used in place: its page takes the pointer until it is let go, and it alone answers.
   * No line is drawn around it: its control, pressed at its corner, says which one it is.
   */
  #startUse(id: string): void {
    const slot = this.#slots.get(id);
    if (!slot || !this.#urlOf(id)) return;
    this.#freshen(id);
    this.#used = id;
    const frame = slot.frame ?? this.#lay(id, slot);
    // Asked for by a double press, its page is seen as soon as it has something to show: unseen, it
    // would take the presses of a person who sees only its still.
    this.#unhide(frame);
    show(frame);
    this.#askAgain(id, frame);
    // Used in place, its page keeps its presses and its wheels: no glance hands them on.
    this.#tell(frame, { type: "glance", on: false });
    this.#tell(frame, { type: "use", on: true });
    if (this.#glanced === id) this.#glanced = null;
    this.#outlines.clear(id);
    // Its page takes the pointer once it guards its pinches (`ready`): until then, a pinch over a
    // document that guards nothing zooms the page itself.
    slot.box.style.pointerEvents = this.#ready.has(frame) ? "auto" : "";
    this.#setApart();
    this.#showUse();
  }

  /** Lets the screen in use go: the canvas takes the pointer again. */
  stopUse(): void {
    const slot = this.#used ? this.#slots.get(this.#used) : undefined;
    this.#tell(slot?.frame, { type: "use", on: false });
    this.#used = null;
    if (slot) {
      // The keyboard back to the board: its page held it from the first press made in it.
      if (slot.frame && document.activeElement === slot.frame) slot.frame.blur();
      slot.box.style.pointerEvents = "";
    }
    this.#setApart();
    this.#showUse();
  }

  #off(slot: Slot): void {
    if (!slot.frame) return;
    this.#order.forget(slot.frame);
    this.#shells.forget(slot.frame);
    this.#channels.get(slot.frame)?.close();
    const id = slot.box.dataset.screen ?? "";
    if (id === this.#roll.id) this.#roll.end();
    this.#outlines.clear(id);
    this.#dropUpdate(id);
    this.#leave(id);
    if (this.#open.has(id)) this.#closing.set(slot.frame, "removed");
    else slot.frame.remove();
    slot.frame = null;
    slot.url = null;
    this.#live--;
    this.#tellOpen();
  }

  /** A screen renamed: its iframe's title follows (BRD-05). */
  rename(screenId: string): void {
    const frame = this.#slots.get(screenId)?.frame;
    if (frame) frame.title = this.#options.nameOf(screenId);
  }

  /** A screen drawn again: its mark follows what the drawing found. */
  rewarn(screenId: string): void {
    this.#around.rewarn(screenId);
  }

  /**
   * A screen's content changed (BRD-07): its page shows it (`#update()`), and an
   * agent's write is marked as the agent's for a moment, by a ring around it and beside its name.
   */
  refresh(screenId: string, byAgent: boolean): void {
    if (this.#shut.delete(screenId)) this.scan();
    const slot = this.#slots.get(screenId);
    this.#around.rewarn(screenId);
    const still = this.#stillOf(screenId);
    const upTo = this.#updates.ownUpTo(screenId);
    // Sized by its viewport from now on, its page gives way to its still, once no one is at it.
    if (slot?.frame && still !== null && upTo === 0 && !this.#isKept(screenId)) this.#off(slot);
    const url = this.#urlOf(screenId);
    // Changed by its own page, which shows the change already, and maybe by another's since.
    const own = !byAgent && versionIn(url) <= upTo;
    // Its still alone was drawn again: its page, laid live to be edited, is the one it shows.
    const drawn = still !== null && versionIn(url) === versionIn(slot?.url ?? null);
    if (slot && url && !drawn) this.#update(slot, screenId, url, { own });
    if (byAgent && this.#options.marksAgent) this.#around.wrote(screenId);
  }

  dispose(): void {
    this.#motion.dispose();
    this.#roll.dispose();
    this.#shells.dispose();
    clearTimeout(this.#keeping);
    this.#updates.dispose();
    for (const { frame } of this.#slots.values()) if (frame) this.#channels.get(frame)?.close();
    this.#order.clear();
    this.#stale.clear();
    this.#leaving.clear();
    this.#around.dispose();
    this.root.remove();
    this.marks.remove();
    this.#slots.clear();
  }
}
