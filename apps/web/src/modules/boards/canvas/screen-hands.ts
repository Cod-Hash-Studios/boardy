import type { Geometry } from "@app/canvas/geometry/geometry";
import { type BoardItem, isLine } from "@app/canvas/model/board-item";
import type { Board } from "@app/canvas/tools/board";
import type { Editor } from "@app/canvas/tools/editor";
import { gripAt } from "@app/canvas/tools/grips";
import { slackAt } from "@app/canvas/tools/pick";
import type { ScreenMessage } from "@app/types/modules/screens/channel";
import type { EditScreenInput } from "@app/types/modules/screens/inputs";
import type { ScreenElements } from "../engine/element-outlines";
import { isMac } from "../engine/keys";
import { undoesBrowserZoom, zoomedByBrowser } from "../engine/page-zoom";
import type { Place } from "../engine/screen-box";
import { ElementGrips, type ElementStyle, type ScreenSeenAt } from "./element-grips";
import { focusBoard } from "./hands";
import type { LiveScreens } from "./live-screens";

/** Two presses a page hands on this close in time use its screen in place. */
const DOUBLE_PRESS_MS = 400;
/** How far about a selection's box the canvas keeps the pointer, for its handles, in CSS pixels. */
const HANDLE_PX = 8;
const SVG = "http://www.w3.org/2000/svg";

export interface ScreenHandsOptions {
  readonly editor: Editor;
  readonly screens: LiveScreens;
  readonly mayWrite: () => boolean;
  /** Whether the next click is someone else's, a comment's to pin: no page takes the pointer. */
  readonly isAwaited: () => boolean;
  /** Other elements of a screen's page under the pointer or selected (BRD-50). */
  readonly onElement?: (screenId: string, elements: ScreenElements) => void;
  /** A change a person made in a screen's page, to write. */
  readonly onScreenEdits?: (screenId: string, input: EditScreenInput) => void;
  /** A space or the corners of an element set by its handles (BRD-67), to write. */
  readonly onElementStyle?: (screenId: string, style: ElementStyle) => void;
}

/**
 * The pointer between the board and its screens' live pages (decision 0034): a page under it takes
 * it at a glance, or whole once used in place, and hands the board its gestures, played on `host` as
 * the browser would tell them. The canvas takes no pointer: over the page that has it, each thing
 * that lies there gets an unseen outline of its own shape, which keeps its presses the board's.
 */
export class ScreenHands {
  readonly #host: HTMLElement;
  readonly #options: ScreenHandsOptions;
  readonly #abort = new AbortController();
  /** The unseen outlines, on the board's own scale. */
  readonly #over = document.createElementNS(SVG, "svg");
  readonly #grips: ElementGrips;
  /** What of them is laid. */
  #laid = "";
  /** The screen whose page holds a press, until it is let go. */
  #held: string | null = null;
  /** Where that press was, until the browser says the person made it: only then is it played. */
  #waiting: (MouseEventInit & Place) | null = null;
  #lastPress: { readonly id: string; readonly at: number } | null = null;
  /** The pointer's last move on the board, and the last wheel since: where it rests. */
  #pointed: MouseEvent | null = null;
  #wheeled: MouseEvent | null = null;
  /** The keyboard about to be taken back from a page, unless the page says more first. */
  #takingBack = 0;

  /** Made once the board's own hands listen to `host`: it is told after them that the pointer moved. */
  constructor(host: HTMLElement, options: ScreenHandsOptions) {
    this.#host = host;
    this.#options = options;
    this.#over.setAttribute("aria-hidden", "true");
    this.#over.dataset.boardLayer = "over-pages";
    // A side of zero would draw nothing of it; a shape no fill is said of is painted black.
    this.#over.style.cssText =
      "position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;fill:none;pointer-events:none;transform-origin:0 0";
    options.screens.layer.root.after(this.#over);
    this.#grips = new ElementGrips({
      placeOf: (id) => this.#placeOf(id),
      onReach: () => this.#glance(null),
      // As the browser would tell it, had the hand moved by a hair.
      onLeave: ({ clientX, clientY }) =>
        host.dispatchEvent(new PointerEvent("pointermove", { clientX, clientY, isPrimary: true })),
      onTry: (id, { sha256, at }, values) => this.previewElement(id, sha256, [at], values),
      onSet: (id, style) => options.onElementStyle?.(id, style),
    });
    host.append(this.#grips.root);
    this.#listen();
  }

  close(): void {
    this.#abort.abort();
    cancelAnimationFrame(this.#takingBack);
    this.#over.remove();
    this.#grips.close();
  }

  /** The board, or where it is looked at from, changed under a page that has the pointer. */
  follow(): void {
    this.#lay();
    this.#grips.follow();
  }

  /** The canvas takes the pointer back: another tool in hand, a click awaited. */
  takeBack(): void {
    this.#glance(null);
  }

  /** Elements of a screen selected from a panel of the board; none, let go. */
  pickElements(id: string, sha256: string, at: readonly number[]): void {
    if (!this.#options.mayWrite()) return;
    if (at.length > 0) this.#options.editor.select([]);
    this.#layer.pick(id, sha256, at);
  }

  hoverElement(id: string, sha256: string, at: number | null): void {
    if (this.#options.mayWrite()) this.#layer.aim(id, sha256, at);
  }

  previewElement(...[id, sha256, at, values]: Parameters<LiveScreens["layer"]["preview"]>): void {
    if (this.#options.mayWrite()) this.#layer.preview(id, sha256, at, values);
  }

  get #layer(): LiveScreens["layer"] {
    return this.#options.screens.layer;
  }

  /** Whether a double press uses a screen: who only reads holds the hand, never the pointer's tool. */
  get #mayUse(): boolean {
    const { editor, mayWrite, isAwaited } = this.#options;
    return mayWrite() ? editor.tool === "select" : !isAwaited();
  }

  #listen(): void {
    const { signal } = this.#abort;
    const host = this.#host;
    const layer = this.#layer;
    layer.listen({
      elements: (id, elements) => {
        this.#grips.select(id, elements);
        this.#options.onElement?.(id, elements);
      },
      heard: (id, message) => this.#heard(id, message),
      // Its page just ready, or the view moved by a wheel: the pointer rests on a page that was not
      // handed it, and a press there, with no move before, is that page's all the same.
      ready: () => this.#aimAgain(layer.glanced ? null : this.#pointed),
      rested: () => {
        const wheeled = this.#wheeled;
        this.#wheeled = null;
        this.#aimAgain(wheeled);
      },
    });
    window.addEventListener("wheel", (event) => this.#pinched(event), {
      signal,
      capture: true,
      passive: false,
    });
    // Zoomed by the browser, a page glanced would keep the pinch out that undoes it.
    window.visualViewport?.addEventListener(
      "resize",
      () => {
        if (zoomedByBrowser()) this.#glance(null);
      },
      { signal },
    );
    window.addEventListener("keydown", (event) => this.#escaped(event), { signal, capture: true });
    // A drag a page handed on whose release the board heard itself: its page lost it.
    window.addEventListener(
      "pointerup",
      (event) => {
        if (!this.#held || !event.isTrusted) return;
        this.#letGo("pointerup", { clientX: event.clientX, clientY: event.clientY });
      },
      { signal, capture: true },
    );
    host.addEventListener("pointerdown", (event) => this.#pressed(event), {
      signal,
      capture: true,
    });
    host.addEventListener("dblclick", (event) => this.#entered(event), { signal });
    host.addEventListener("pointermove", (event) => this.#moved(event), { signal });
    host.addEventListener(
      "pointerleave",
      () => {
        layer.point(null);
        this.#pointed = null;
        this.#wheeled = null;
        this.#glance(null);
      },
      { signal },
    );
    host.addEventListener(
      "wheel",
      (event) => {
        // The pointer stays where it was: the page under it is looked for again once the view rests.
        this.#wheeled = event;
        this.#glance(null);
        // The browser's own, not one a page handed on: no page has the wheel any more.
        if (event.isTrusted) layer.endRoll();
      },
      { signal, passive: true },
    );
  }

  #moved(event: PointerEvent): void {
    const { editor } = this.#options;
    this.#pointed = event;
    this.#wheeled = null;
    const box = this.#host.getBoundingClientRect();
    const at = { x: event.clientX - box.left, y: event.clientY - box.top };
    this.#layer.point(at, event.buttons !== 0);
    this.#glanceAt(event);
    // A page handed the pointer outlines its own elements: the board draws no second outline.
    if (this.#layer.glanced) editor.leave();
  }

  /**
   * A pinch out is the browser's while the page itself is zoomed. One over what lies on the board
   * without being its own, a comment's pin, zooms the board all the same.
   */
  #pinched(event: WheelEvent): void {
    if (!(event.ctrlKey || event.metaKey)) return;
    if (undoesBrowserZoom(event)) {
      event.stopImmediatePropagation();
      return;
    }
    event.preventDefault();
    const { clientX, clientY, target } = event;
    if (target instanceof Node && this.#host.contains(target)) return;
    const { left, right, top, bottom } = this.#host.getBoundingClientRect();
    if (clientX < left || clientX > right || clientY < top || clientY > bottom) return;
    event.stopPropagation();
    this.#host.dispatchEvent(new WheelEvent("wheel", event));
  }

  #escaped(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !this.#layer.used) return;
    event.stopImmediatePropagation();
    this.#layer.stopUse();
  }

  #pressed(event: PointerEvent): void {
    // On a handle of the element selected, which it keeps.
    if (this.#grips.holds(event.target)) return;
    const layer = this.#layer;
    // A press on the board, outside every page: an element selected in a page is let go.
    layer.unpick();
    // A real press the board took while a page had the pointer is the board's to its end: its moves
    // would go to a page that never saw it start.
    if (event.isTrusted) {
      if (this.#held) this.#letGo("pointercancel", {});
      this.#glance(null);
    }
    if (layer.used && !layer.holds(event.target)) layer.stopUse();
  }

  /**
   * Who only reads uses a screen in place by a double press on what shows of it where no page has
   * the pointer; who may change the board edits it in its page (BRD-50).
   */
  #entered(event: MouseEvent): void {
    if (this.#options.mayWrite() || !this.#mayUse || this.#layer.used) return;
    const id = this.#screenAt(event);
    if (id && this.#layer.use(id)) this.#lay();
  }

  // The pointer, at a glance.

  /**
   * A live screen under the pointer, with the select or the hand tool and no button held, takes the
   * pointer: the select tool aims at its elements (BRD-50), the hand plays its hovers. Anywhere else,
   * and over the handles of what is selected, the board keeps it.
   */
  #glanceAt(event: MouseEvent): void {
    // A move told on the page that has the pointer, not yet one the browser can hit: it keeps it.
    if ((this.#held && !this.#waiting) || this.#layer.glances(event.target)) return;
    const { editor, mayWrite, isAwaited } = this.#options;
    const isFree =
      event.buttons === 0 &&
      !editor.busy &&
      !isAwaited() &&
      (event.target === this.#host || event.target instanceof SVGElement) &&
      (editor.tool === "select" || editor.tool === "hand") &&
      !this.#layer.used;
    const id = isFree && !this.#isOnGrip(event) ? this.#screenAt(event) : null;
    this.#glance(id, mayWrite() && editor.tool === "select", event);
  }

  #glance(id: string | null, edit = false, from: MouseEvent | null = null): void {
    this.#layer.glance(id, edit, from && { x: from.clientX, y: from.clientY });
    this.#lay();
  }

  /** The pointer looked at again where it rests, with no button held. */
  #aimAgain(at: MouseEvent | null): void {
    if (at) this.#glanceAt(at);
  }

  #placeOf(id: string): ScreenSeenAt | null {
    const { board, camera } = this.#options.editor;
    const screen = this.#options.mayWrite() ? board.get(id) : undefined;
    if (!screen) return null;
    const { zoom } = camera;
    const { x, y, w, h } = board.geometry(screen).bounds;
    return { x: (x - camera.x) * zoom, y: (y - camera.y) * zoom, w: w * zoom, h: h * zoom, zoom };
  }

  #boardAt({ clientX, clientY }: MouseEvent): { x: number; y: number } {
    const { x, y, zoom } = this.#options.editor.camera;
    const box = this.#host.getBoundingClientRect();
    return { x: (clientX - box.left) / zoom + x, y: (clientY - box.top) / zoom + y };
  }

  #isOnGrip(event: MouseEvent): boolean {
    const { editor } = this.#options;
    const box = editor.interaction.selection;
    if (!box) return false;
    const turns = editor.selected().every(({ typeName }) => typeName === "object");
    return gripAt(box, turns, this.#boardAt(event), editor.camera.zoom) !== null;
  }

  /** The screen a point of the window falls on, where nothing a press would take lies over it. */
  #screenAt(event: MouseEvent): string | null {
    const { editor } = this.#options;
    const { board } = editor;
    const point = this.#boardAt(event);
    const slack = slackAt(editor);
    let top: BoardItem | null = null;
    for (const item of board.near({
      x: point.x - slack,
      y: point.y - slack,
      w: 2 * slack,
      h: 2 * slack,
    })) {
      if (!coversPages(item, board)) continue;
      const reach = isHollow(item) ? slack + board.halfWidthOf(item) : 0;
      if (board.geometry(item).distanceTo(point) > reach) continue;
      if (!top || board.compare(item, top) > 0) top = item;
    }
    return top?.typeName === "screen" ? top.id : null;
  }

  /** The unseen outlines of what lies over the page that has the pointer, and of what is selected. */
  #lay(): void {
    const { editor } = this.#options;
    const { board, camera } = editor;
    const id = this.#layer.glanced;
    const screen = id ? board.get(id) : undefined;
    if (!screen) {
      if (this.#laid) this.#over.replaceChildren();
      this.#laid = "";
      return;
    }
    const { x, y, zoom } = camera;
    this.#over.style.transform = `translate(${-x * zoom}px,${-y * zoom}px) scale(${zoom})`;
    const slack = slackAt(editor);
    const outlines = board
      .near(board.geometry(screen).bounds)
      .filter((item) => coversPages(item, board) && board.compare(item, screen) > 0)
      .map((item) =>
        outlineOf(board.geometry(item), {
          isHollow: isHollow(item),
          width: 2 * (slack + board.halfWidthOf(item)),
        }),
      );
    const box = editor.interaction.selection;
    if (box) outlines.push(aboutOf(box, (2 * HANDLE_PX) / zoom));
    // Laid again under the pointer, they would tell it moved without end.
    const laid = outlines.map((one) => one.outerHTML).join("");
    if (laid === this.#laid) return;
    this.#laid = laid;
    this.#over.replaceChildren(...outlines);
  }

  // What a page says.

  /**
   * Believed on nothing (decision 0032): Escape from the page in use; a gesture from the page the
   * pointer was handed to; the palette's chord (BRD-63) from the page that has the keyboard, once a
   * person pressed, whoever they are: it changes nothing; what it says of its elements edited in place (BRD-50), for who may change
   * the board, from the page in edit alone.
   */
  #heard(id: string, message: ScreenMessage): void {
    const layer = this.#layer;
    const { editor, mayWrite, onScreenEdits } = this.#options;
    if (message.type === "escape") {
      if (layer.used === id) layer.stopUse();
      return;
    }
    if ("x" in message) {
      this.#handed(id, message);
      return;
    }
    if (message.type === "outlined") {
      layer.outline(id, message);
      return;
    }
    if (message.type === "spaced") {
      if (mayWrite()) this.#grips.tell(id, message.box);
      return;
    }
    if (message.type === "palette") {
      const isPressed = layer.hasKeyboard(id) && navigator.userActivation.isActive;
      if (!isPressed || layer.used === id) return;
      const command = isMac() ? { metaKey: true } : { ctrlKey: true };
      const chord = new KeyboardEvent("keydown", { key: "k", bubbles: true, ...command });
      this.#host.dispatchEvent(chord);
      return;
    }
    if (!mayWrite() || !layer.inEdit(id, message)) return;
    cancelAnimationFrame(this.#takingBack);
    if (message.type === "picked") {
      layer.picked(id);
      editor.select([]);
    } else if (message.type === "screen") {
      // The screen itself, and the keyboard its page held. Taken a frame later: said just before a
      // press in the page, it would take the keyboard from the words typed there since.
      this.#takingBack = requestAnimationFrame(() => {
        if (layer.hasKeyboard(id)) focusBoard(this.#host);
      });
      editor.select([id]);
    } else if (message.type === "key") {
      if (!layer.hasKeyboard(id)) return;
      layer.unpick();
      focusBoard(this.#host);
      this.#host.dispatchEvent(new KeyboardEvent("keydown", { key: message.key, bubbles: true }));
    } else if (message.type === "editing") layer.editingIn(message.on ? id : null);
    else if (message.type === "edits")
      onScreenEdits?.(id, { sha256: message.sha256, edits: message.edits });
  }

  /**
   * A gesture a page hands the board: its press, the moves and the release that follow it, its menu,
   * its wheel, played where it stands in the window, so that a screen is selected and dragged and the
   * board moved as over its image; a double press uses the screen in place.
   */
  #handed(id: string, message: Extract<ScreenMessage, { x: number }>): void {
    const layer = this.#layer;
    const at = layer.handedAt(id, message, this.#held === id);
    if (!at) return;
    const { type } = message;
    // The end of a press it was not heard to make, or that the board ended itself.
    if ((type === "move" || type === "release") && this.#held !== id) return;
    const where = {
      ...at,
      shiftKey: message.shift,
      ctrlKey: message.ctrl,
      metaKey: message.meta,
      altKey: message.alt,
    };
    if (type === "wheel") {
      const { dx: deltaX, dy: deltaY, mode: deltaMode } = message;
      const init = { ...where, deltaX, deltaY, deltaMode, bubbles: true, cancelable: true };
      this.#host.dispatchEvent(new WheelEvent("wheel", init));
    } else if (type === "menu") {
      const init = { ...where, button: 2, bubbles: true, cancelable: true };
      this.#host.dispatchEvent(new MouseEvent("contextmenu", init));
    } else if (type === "press") {
      const now = performance.now();
      const isSecond = this.#lastPress?.id === id && now - this.#lastPress.at < DOUBLE_PRESS_MS;
      this.#lastPress = { id, at: now };
      if (isSecond && layer.pressed && this.#mayUse && layer.use(id)) {
        this.#lay();
        return;
      }
      if (this.#held) this.#letGo("pointercancel", where);
      // The page keeps the pointer until the press is let go.
      this.#held = id;
      this.#waiting = where;
      this.#playWaiting();
    } else {
      this.#playWaiting();
      if (!this.#held) return;
      if (type === "release") this.#letGo("pointerup", where);
      else if (!this.#waiting) this.#play("pointermove", where);
    }
  }

  /**
   * Played before, a press no person made would have the board drag the screen after the pointer. Nor
   * is one the page no longer has the pointer for: the board moved meanwhile, or its tool did.
   */
  #playWaiting(): void {
    if (!this.#held || !this.#waiting || !this.#layer.pressed) return;
    const where = this.#waiting;
    if (!this.#layer.takes(this.#held, where)) {
      this.#held = null;
      this.#waiting = null;
      return;
    }
    this.#waiting = null;
    this.#play("pointerdown", where);
  }

  /** The press a page holds ends; one never played goes nowhere. */
  #letGo(type: "pointerup" | "pointercancel", where: MouseEventInit): void {
    const wasPlayed = !this.#waiting;
    this.#held = null;
    this.#waiting = null;
    if (wasPlayed) this.#play(type, where);
  }

  #play(
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
    where: MouseEventInit,
  ): void {
    this.#host.dispatchEvent(
      new PointerEvent(type, {
        ...where,
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
      }),
    );
  }
}

/** What a press on a page would have to go through: a locked drawing is passed, as on the board. */
const coversPages = (item: BoardItem, board: Board): boolean =>
  item.typeName === "screen" || (item.typeName === "object" && !board.isLocked(item));

/** Pressed on its line alone: inside it, the press is the page's. */
const isHollow = (item: BoardItem): boolean =>
  isLine(item) || (item.typeName === "object" && item.kind === "shape" && item.fill === undefined);

function outlineOf(
  geometry: Geometry,
  { isHollow, width }: { isHollow: boolean; width: number },
): SVGPathElement {
  const path = document.createElementNS(SVG, "path");
  let drawn = "";
  let last: { x: number; y: number } | null = null;
  for (const [from, to] of geometry.sides()) {
    if (!last || last.x !== from.x || last.y !== from.y) drawn += `M${from.x} ${from.y}`;
    drawn += `L${to.x} ${to.y}`;
    last = to;
  }
  path.setAttribute("d", drawn);
  path.setAttribute("stroke-width", String(width));
  path.style.pointerEvents = isHollow ? "stroke" : "fill";
  return path;
}

function aboutOf(
  { box, angle }: NonNullable<Editor["interaction"]["selection"]>,
  width: number,
): SVGRectElement {
  const rect = document.createElementNS(SVG, "rect");
  const { x, y, w, h } = box;
  for (const [name, value] of Object.entries({ x, y, width: w, height: h }))
    rect.setAttribute(name, String(value));
  rect.setAttribute("stroke-width", String(width));
  const turn = (angle * 180) / Math.PI;
  if (turn !== 0) rect.setAttribute("transform", `rotate(${turn} ${x + w / 2} ${y + h / 2})`);
  rect.style.pointerEvents = "stroke";
  return rect;
}
