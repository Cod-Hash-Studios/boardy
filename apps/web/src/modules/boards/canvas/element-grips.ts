import type { ScreenMessage, StyleValues } from "@app/types/modules/screens/channel";
import type { ScreenElements } from "../engine/element-outlines";

/** The spaces of an element as its page says them. */
export type ElementSpaces = NonNullable<Extract<ScreenMessage, { type: "spaced" }>["box"]>;
type Space = ElementSpaces["spaces"][number];
type Side = Exclude<Space["is"], "row-gap" | "column-gap">;

/** Values set by hand on an element, by its place in the file of that SHA-256. */
export interface ElementStyle {
  readonly sha256: string;
  readonly at: number;
  readonly values: StyleValues;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Rect extends Point {
  readonly w: number;
  readonly h: number;
}

/** Where a screen stands on the board's element, and the zoom it is seen at. */
export interface ScreenSeenAt extends Rect {
  readonly zoom: number;
}

export interface ElementGripsOptions {
  /** `null` for one that is not there, or that the person may not change. */
  readonly placeOf: (screenId: string) => ScreenSeenAt | null;
  /** The pointer came over a handle: no page has it any more. */
  readonly onReach: () => void;
  /** It left one, there: whatever lies under it is the board's to look for. */
  readonly onLeave: (at: MouseEvent) => void;
  /** Values seen on the element and not written; `null`, taken off. */
  readonly onTry: (
    screenId: string,
    style: Omit<ElementStyle, "values">,
    values: StyleValues | null,
  ) => void;
  readonly onSet: (screenId: string, style: ElementStyle) => void;
}

/** One handle: what it sets, where it stands, and how much of the pointer's way it takes. */
interface Grip {
  readonly is: Space["is"] | "border-radius";
  readonly worth: number;
  readonly most: number;
  /** What a pixel of the pointer to the right and down adds to it. */
  readonly pull: Point;
  readonly middle: Point;
  /** What it sets, lit under it; none for a corner. */
  readonly space?: Rect;
}

/** How long the handles stay once the pointer left their element: it may be on its way to one. */
const LEAVE_MS = 160;
/** An element seen smaller on a side has no handle there: they would hide what they set. */
const SHORTEST = 48;
/** A gap's side, which its handle lies along. */
const SHORTEST_GAP = 20;
/** The nearest a handle stands to its element's edge, and a corner's to its corner. */
const INSET = 6;
const INSET_CORNER = 12;
const OPPOSITE: Readonly<Record<Side, Side>> = {
  "padding-top": "padding-bottom",
  "padding-right": "padding-left",
  "padding-bottom": "padding-top",
  "padding-left": "padding-right",
};
const SIDES = Object.keys(OPPOSITE) as Side[];
/** What two rectangles share, of no size where they share nothing. */
const shared = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
};

/**
 * The handles of the element selected in a screen's page (BRD-67), laid over it by the board while the
 * pointer is on it: the padding of each side, the gaps between what it holds, its corners. Dragged,
 * the page wears the value and says where that leaves its spaces, which the handles follow; let go,
 * it is written. All they say comes from the page: believed on nothing but where to lay them, on its
 * own screen.
 */
export class ElementGrips {
  readonly root = document.createElement("div");
  readonly #options: ElementGripsOptions;
  readonly #lit = document.createElement("div");
  readonly #value = document.createElement("div");
  readonly #laid = new Map<string, HTMLDivElement>();
  #told: { readonly id: string; readonly box: ElementSpaces } | null = null;
  #selected: { readonly id: string; readonly elements: ScreenElements } | null = null;
  #grips = new Map<string, Grip>();
  /** The handle under the pointer, and the one held, with where it was taken and what it sets now. */
  #reached: string | null = null;
  #held: {
    readonly key: string;
    readonly id: string;
    readonly box: ElementSpaces;
    readonly grip: Grip;
    readonly from: Point;
    readonly zoom: number;
    worth: number;
    values: StyleValues | null;
  } | null = null;
  #isOver = false;
  #leaving: ReturnType<typeof setTimeout> | undefined;
  readonly #abort = new AbortController();

  constructor(options: ElementGripsOptions) {
    this.#options = options;
    this.root.setAttribute("aria-hidden", "true");
    this.root.dataset.boardLayer = "grips";
    this.root.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none";
    this.#lit.style.cssText = "position:absolute;background:var(--info);opacity:0.16";
    this.#value.dataset.gripValue = "";
    this.#value.style.cssText =
      "position:absolute;transform:translate(-50%,10px);white-space:nowrap;font:500 11px/1 var(--font-sans,system-ui);font-variant-numeric:tabular-nums;color:var(--info-foreground);background:var(--info);padding:3px 6px;border-radius:var(--radius-item)";
    window.addEventListener("keydown", (event) => this.#escaped(event), {
      signal: this.#abort.signal,
      capture: true,
    });
  }

  close(): void {
    this.#abort.abort();
    clearTimeout(this.#leaving);
    this.root.remove();
  }

  holds(target: EventTarget | null): boolean {
    return target instanceof Node && this.root.contains(target);
  }

  /** The spaces a page says of its element selected; `null`, none. */
  tell(id: string, box: ElementSpaces | null): void {
    // Of the screen an element is selected in alone; said just before the board knows it is.
    const heard = this.#selected?.id ?? (box ? id : this.#told?.id);
    if (id !== heard) return;
    this.#told = box && { id, box };
    const held = this.#held;
    // Its file was written meanwhile: what is held is of an element that is no longer known.
    if (held && (!box || held.id !== id || !isSame(held.box, box))) this.#letGo();
    this.#over(box?.over ?? false);
    this.follow();
  }

  /** The elements a screen has selected, as the board knows them: a page alone selects nothing. */
  select(id: string, elements: ScreenElements): void {
    if (elements.selected.length > 0) this.#selected = { id, elements };
    else if (this.#selected?.id === id) this.#selected = null;
    this.follow();
  }

  /** The board moved under them. */
  follow(): void {
    this.#grips = this.#shown();
    if (this.#grips.size === 0 && this.#laid.size === 0) return;
    for (const [key, laid] of this.#laid)
      if (!this.#grips.has(key) && this.#held?.key !== key) {
        laid.remove();
        this.#laid.delete(key);
        if (this.#reached === key) this.#reached = null;
      }
    for (const [key, grip] of this.#grips) {
      const laid = this.#laid.get(key) ?? this.#lay(key, grip);
      laid.style.left = `${grip.middle.x}px`;
      laid.style.top = `${grip.middle.y}px`;
    }
    this.#light();
  }

  /** Whether the pointer is over the element or a handle, a moment after it left at most. */
  #over(isOver: boolean): void {
    if (isOver) {
      clearTimeout(this.#leaving);
      this.#leaving = undefined;
      this.#isOver = true;
    } else if (this.#isOver)
      // Said again while the element moves: the moment is counted from the first.
      this.#leaving ??= setTimeout(() => {
        this.#leaving = undefined;
        if (this.#reached || this.#held) return;
        this.#isOver = false;
        this.follow();
      }, LEAVE_MS);
  }

  #shown(): Map<string, Grip> {
    const told = this.#told;
    const on = this.#selected;
    const grips = new Map<string, Grip>();
    if (!told || !this.#isOver || on?.id !== told.id) return grips;
    const { selected, sha256 } = on.elements;
    if (selected.length !== 1 || selected[0] !== told.box.at || sha256 !== told.box.sha256)
      return grips;
    const place = this.#options.placeOf(told.id);
    if (!place) return grips;
    return gripsOf(told.box, place);
  }

  #lay(key: string, { is, pull }: Grip): HTMLDivElement {
    const laid = document.createElement("div");
    const isCorner = is === "border-radius";
    const isAcross = pull.x !== 0;
    laid.dataset.grip = is;
    const cursor = isCorner
      ? pull.x === pull.y
        ? "nwse-resize"
        : "nesw-resize"
      : isAcross
        ? "ew-resize"
        : "ns-resize";
    const [width, height] = isCorner ? [16, 16] : isAcross ? [12, 28] : [28, 12];
    laid.style.cssText = `position:absolute;display:grid;place-items:center;width:${width}px;height:${height}px;transform:translate(-50%,-50%);cursor:var(--cursor-${cursor});pointer-events:auto;touch-action:none`;
    const mark = document.createElement("div");
    mark.className = "rounded-full";
    mark.style.cssText = isCorner
      ? "box-sizing:border-box;width:9px;height:9px;background:var(--info-foreground);border:1.5px solid var(--info)"
      : `width:${isAcross ? 3 : 18}px;height:${isAcross ? 18 : 3}px;background:var(--info);box-shadow:0 0 0 1px var(--info-foreground)`;
    laid.append(mark);
    laid.addEventListener("pointerenter", () => {
      this.#reached = key;
      this.#options.onReach();
      this.#light();
    });
    laid.addEventListener("pointerleave", (event) => this.#leave(key, event));
    laid.addEventListener("pointerdown", (event) => this.#take(key, laid, event));
    laid.addEventListener("pointermove", (event) => {
      event.stopPropagation();
      if (this.#held?.key === key) this.#drag(event);
    });
    laid.addEventListener("pointerup", (event) => {
      event.stopPropagation();
      if (this.#held?.key !== key) return;
      this.#set();
      // It went less far than the hand, which may stay where it let go.
      const { left, right, top, bottom } = laid.getBoundingClientRect();
      const { clientX: x, clientY: y } = event;
      if (x < left || x > right || y < top || y > bottom) this.#leave(key, event);
    });
    laid.addEventListener("lostpointercapture", () => {
      if (this.#held?.key === key) this.#letGo();
    });
    this.#laid.set(key, laid);
    this.root.append(laid);
    return laid;
  }

  #leave(key: string, at: MouseEvent): void {
    if (this.#reached !== key) return;
    this.#reached = null;
    this.#over(this.#told?.box.over ?? false);
    this.#light();
    this.#options.onLeave(at);
  }

  #take(key: string, laid: HTMLDivElement, event: PointerEvent): void {
    event.stopPropagation();
    const grip = this.#grips.get(key);
    const told = this.#told;
    const place = told && this.#options.placeOf(told.id);
    if (event.button !== 0 || !grip || !place) return;
    laid.setPointerCapture(event.pointerId);
    const from = { x: event.clientX, y: event.clientY };
    this.#held = { key, ...told, grip, from, zoom: place.zoom, worth: grip.worth, values: null };
    this.#light();
  }

  /** Alt takes the side facing it too, with Shift the four; Shift alone goes ten by ten. */
  #drag({ clientX, clientY, altKey, shiftKey }: PointerEvent): void {
    const held = this.#held;
    if (!held) return;
    const { grip, from, zoom, box } = held;
    const way = ((clientX - from.x) * grip.pull.x + (clientY - from.y) * grip.pull.y) / zoom;
    const step = shiftKey && !altKey ? 10 : 1;
    const worth = Math.min(grip.most, Math.max(0, Math.round((grip.worth + way) / step) * step));
    const sides = altKey ? (shiftKey ? SIDES : "facing") : "alone";
    // Brought back to what it was, nothing is written.
    const isAsWas = worth === Math.round(grip.worth) && !altKey;
    const values = isAsWas ? null : valuesOf(grip.is, worth, box, sides);
    if (JSON.stringify(values) === JSON.stringify(held.values)) return;
    held.worth = worth;
    held.values = values;
    this.#options.onTry(held.id, box, values);
    this.#light();
  }

  #set(): void {
    const held = this.#held;
    this.#held = null;
    if (held?.values) {
      const { sha256, at } = held.box;
      this.#options.onSet(held.id, { sha256, at, values: held.values });
    }
    this.#over(this.#told?.box.over ?? false);
    this.#light();
  }

  /** Given up: the element is as its file says it. */
  #letGo(): void {
    const held = this.#held;
    this.#held = null;
    if (held?.values) this.#options.onTry(held.id, held.box, null);
    this.#light();
  }

  #escaped(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !this.#held) return;
    event.stopImmediatePropagation();
    this.#letGo();
  }

  /** The space of the handle held or under the pointer, and what it is worth: held, what is written. */
  #light(): void {
    const grip = this.#grips.get(this.#held?.key ?? this.#reached ?? "");
    if (!grip) {
      this.#lit.remove();
      this.#value.remove();
      return;
    }
    this.#value.textContent = String(Math.round(this.#held?.worth ?? grip.worth));
    this.#value.style.left = `${grip.middle.x}px`;
    this.#value.style.top = `${grip.middle.y}px`;
    this.root.append(this.#value);
    const { space } = grip;
    if (!space) {
      this.#lit.remove();
      return;
    }
    this.#lit.style.left = `${space.x}px`;
    this.#lit.style.top = `${space.y}px`;
    this.#lit.style.width = `${space.w}px`;
    this.#lit.style.height = `${space.h}px`;
    this.root.prepend(this.#lit);
  }
}

const isSame = (one: ElementSpaces, other: ElementSpaces) =>
  one.at === other.at && one.sha256 === other.sha256;

/** The declarations that say it: a side's own, or `gap`, whose other way is kept. */
function valuesOf(
  is: Grip["is"],
  worth: number,
  { gap }: ElementSpaces,
  sides: "alone" | "facing" | readonly Side[],
): StyleValues {
  const px = `${worth}px`;
  if (is === "row-gap" || is === "column-gap") {
    if (gap.row === gap.column) return { gap: px };
    return { gap: is === "row-gap" ? `${px} ${gap.column}px` : `${gap.row}px ${px}` };
  }
  if (is === "border-radius" || sides === "alone") return { [is]: px };
  const set = sides === "facing" ? [is, OPPOSITE[is]] : sides;
  return Object.fromEntries(set.map((side) => [side, px]));
}

/** The handles of an element: none out of what is seen of it, nor out of its screen whatever it says. */
function gripsOf(box: ElementSpaces, place: ScreenSeenAt): Map<string, Grip> {
  const { zoom } = place;
  const on = ({ x, y, w, h }: Rect): Rect => ({
    x: place.x + x * zoom,
    y: place.y + y * zoom,
    w: w * zoom,
    h: h * zoom,
  });
  const frame = on(box.frame);
  const seen = shared(on(box.seen), place);
  const isSeen = ({ x, y }: Point) =>
    x >= seen.x && x <= seen.x + seen.w && y >= seen.y && y <= seen.y + seen.h;
  const grips = new Map<string, Grip>();
  const add = (key: string, grip: Grip) => {
    if (!isSeen(grip.middle)) return;
    grips.set(key, grip.space ? { ...grip, space: shared(grip.space, seen) } : grip);
  };
  const isWide = frame.w >= SHORTEST;
  const isTall = frame.h >= SHORTEST;
  box.spaces.forEach((told, i) => {
    const space = on(told);
    const { is } = told;
    const [x, y] = [space.x + space.w / 2, space.y + space.h / 2];
    if (is === "row-gap" || is === "column-gap") {
      const isAcross = is === "column-gap";
      if ((isAcross ? space.h : space.w) < SHORTEST_GAP) return;
      const pull = isAcross ? { x: 1, y: 0 } : { x: 0, y: 1 };
      const worth = isAcross ? box.gap.column : box.gap.row;
      add(`${is} ${i}`, { is, worth, most: MOST, pull, middle: { x, y }, space });
      return;
    }
    if (!isWide || !isTall) return;
    const isAcross = is === "padding-left" || is === "padding-right";
    const from = is === "padding-top" || is === "padding-left" ? 1 : -1;
    // Off its edge, however little there is of it.
    const inset = Math.max(INSET, (isAcross ? space.w : space.h) / 2);
    const middle = isAcross
      ? { x: from > 0 ? space.x + inset : space.x + space.w - inset, y }
      : { x, y: from > 0 ? space.y + inset : space.y + space.h - inset };
    const pull = isAcross ? { x: from, y: 0 } : { x: 0, y: from };
    add(is, { is, worth: isAcross ? told.w : told.h, most: MOST, pull, middle, space });
  });
  if (box.radius === null || !isWide || !isTall) return grips;
  const most = Math.floor(Math.min(box.frame.w, box.frame.h) / 2);
  const inset = Math.min(Math.max(INSET_CORNER, box.radius * zoom), Math.min(frame.w, frame.h) / 2);
  for (const [name, x, y] of CORNERS)
    add(`border-radius ${name}`, {
      is: "border-radius",
      worth: box.radius,
      most,
      pull: { x: x / 2, y: y / 2 },
      middle: {
        x: x > 0 ? frame.x + inset : frame.x + frame.w - inset,
        y: y > 0 ? frame.y + inset : frame.y + frame.h - inset,
      },
    });
  return grips;
}

/** A space wider than any screen's says nothing any more. */
const MOST = 1000;
/** Each corner, and the way to the middle from there. */
const CORNERS = [
  ["top-left", 1, 1],
  ["top-right", -1, 1],
  ["bottom-left", 1, -1],
  ["bottom-right", -1, -1],
] as const;
