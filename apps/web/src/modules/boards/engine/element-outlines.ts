import type { ScreenMessage } from "@app/types/modules/screens/channel";

/** What a screen's page says is outlined in it, in its own pixels, from its top left corner. */
export type Outlined = Extract<ScreenMessage, { type: "outlined" }>;
type Frame = NonNullable<Outlined["hover"]>;
type Selected = NonNullable<Outlined["selected"]>;

/** The elements of a screen under the pointer and selected, by their places in the file of that SHA-256. */
export interface ScreenElements {
  sha256: string;
  hover: number | null;
  selected: readonly number[];
}

/** What is selected, heavier than what is only under the pointer. */
const SELECTED = "outline-width:1.5px";

/** A line of a constant width at any zoom: its box is laid in the display's pixels, and scaled back. */
function line(name: string, look = ""): HTMLDivElement {
  const el = document.createElement("div");
  el.dataset.boardy = name;
  el.className = "element-outline";
  el.style.cssText = `position:absolute;display:none;transform-origin:0 0;transform:scale(var(--inv,1));${look}`;
  return el;
}

/** A line laid over a part of a screen, and never past its edges, whatever its page says. */
function lay(el: HTMLElement, at: Frame | null, within: Frame): void {
  const x = Math.max(0, at?.x ?? 0);
  const y = Math.max(0, at?.y ?? 0);
  const w = at ? Math.min(within.w, at.x + at.w) - x : -1;
  const h = at ? Math.min(within.h, at.y + at.h) - y : -1;
  if (w < 0 || h < 0) {
    el.style.display = "none";
    return;
  }
  el.style.display = "block";
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.width = `calc(${w}px / var(--inv,1))`;
  el.style.height = `calc(${h}px / var(--inv,1))`;
}

/** A box where a screen stands, for its lines. */
function boxOver(...lines: HTMLElement[]): HTMLDivElement {
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position:absolute;pointer-events:none";
  box.append(...lines);
  return box;
}

function stand(box: HTMLDivElement, at: Frame): void {
  box.style.left = `${at.x}px`;
  box.style.top = `${at.y}px`;
  box.style.width = `${at.w}px`;
  box.style.height = `${at.h}px`;
}

/**
 * What is outlined of the elements of the screens' pages (BRD-50), drawn by the board over them: one
 * under the pointer, those selected in one screen, on the whole board. Elements of a layer that moves
 * with the board, whose `--inv` undoes its zoom.
 */
export class ElementOutlines {
  readonly #hover = line("hover");
  readonly #parent = line("parent", "outline-style:dashed");
  /** One for each element selected at once, kept for the next ones. */
  readonly #selection = [line("selection", SELECTED)];
  readonly #size = document.createElement("div");
  readonly #hovering = boxOver(this.#hover);
  readonly #selecting = boxOver(this.#parent, ...this.#selection);
  #hovered: { id: string; at: Frame } | null = null;
  #selected: { id: string; at: Selected } | null = null;
  readonly #standing: (screenId: string) => Frame | null;

  constructor(host: HTMLElement, standing: (screenId: string) => Frame | null) {
    this.#standing = standing;
    this.#size.dataset.boardy = "size";
    this.#size.style.cssText =
      "position:absolute;display:none;transform-origin:0 0;transform:scale(var(--inv,1)) translate(-50%,6px);white-space:nowrap;font:500 11px/1 var(--font-sans,system-ui);font-variant-numeric:tabular-nums;color:var(--info-foreground);background:var(--info);padding:3px 6px;border-radius:var(--radius-item)";
    this.#selecting.append(this.#size);
    host.append(this.#selecting, this.#hovering);
  }

  /** The element under the pointer in a screen's page; with `null`, none in that screen. */
  hover(id: string, at: Frame | null): void {
    if (!at && this.#hovered?.id !== id) return;
    this.#hovered = at && { id, at };
    this.#drawHover();
  }

  /** The elements selected in a screen's page, what holds one and its size; with `null`, none in it. */
  select(id: string, at: Selected | null): void {
    if (!at && this.#selected?.id !== id) return;
    this.#selected = at && { id, at };
    this.#drawSelected();
  }

  /** A screen moved or was resized, or its page hidden or shown. */
  follow(id: string): void {
    if (this.#hovered?.id === id) this.#drawHover();
    if (this.#selected?.id === id) this.#drawSelected();
  }

  #drawHover(): void {
    const on = this.#hovered && this.#standing(this.#hovered.id);
    if (on) stand(this.#hovering, on);
    lay(this.#hover, on ? (this.#hovered?.at ?? null) : null, on ?? NOWHERE);
  }

  #drawSelected(): void {
    const on = this.#selected && this.#standing(this.#selected.id);
    const at = on ? this.#selected?.at : undefined;
    if (on) stand(this.#selecting, on);
    lay(this.#parent, at?.parent ?? null, on ?? NOWHERE);
    const frames = at?.frames ?? [];
    while (this.#selection.length < frames.length) {
      const one = line("selection", SELECTED);
      this.#selection.push(one);
      this.#selecting.append(one);
    }
    this.#selection.forEach((one, i) => {
      lay(one, frames[i] ?? null, on ?? NOWHERE);
    });
    const [first] = frames;
    const shown = at?.size && this.#selection[0]?.style.display === "block" ? at : null;
    this.#size.style.display = shown ? "block" : "none";
    if (!shown?.size || !on || !first) return;
    this.#size.textContent = `${Math.round(shown.size.w)} × ${Math.round(shown.size.h)}`;
    const { x, y, w, h } = first;
    this.#size.style.left = `${(Math.max(0, x) + Math.min(on.w, x + w)) / 2}px`;
    this.#size.style.top = `${Math.min(on.h, y + h)}px`;
  }
}

const NOWHERE: Frame = { x: 0, y: 0, w: 0, h: 0 };
