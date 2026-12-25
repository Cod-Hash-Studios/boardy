import { place, type ScreenBox } from "./screen-box";

/** What the control that lets a screen used in place go is called. */
export interface UseLabels {
  stop: string;
  /** The way back to the board, always in view while a screen is used, and its key. */
  back: string;
  escape: string;
  /** Whether the person may change the board, and so edit a screen's elements in place (BRD-50). */
  editable?: boolean;
}

const STOP_GLYPH =
  "M3.6 3h4.8a.6.6 0 0 1 .6.6v4.8a.6.6 0 0 1-.6.6H3.6a.6.6 0 0 1-.6-.6V3.6a.6.6 0 0 1 .6-.6Z";

/** The key a control answers to, set apart from its words. */
function keyHint(key: string): HTMLSpanElement {
  const hint = document.createElement("span");
  hint.textContent = key;
  hint.style.cssText = "opacity:.6";
  return hint;
}

/** A control's drawing, in its text's colour. */
function glyph(path: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("aria-hidden", "true");
  const drawn = document.createElementNS("http://www.w3.org/2000/svg", "path");
  drawn.setAttribute("d", path);
  drawn.setAttribute("fill", "currentColor");
  svg.append(drawn);
  return svg;
}

/** What lets a screen used in place go: a control at its corner, and the way back over the board. */
export class UseControl {
  /** Where that control stands: at the corner of the screen in use, the way out one can see. */
  readonly #useAt: HTMLDivElement;
  readonly #use: HTMLButtonElement;
  /** While a screen is used, the way back, above the board's toolbar, in view whatever the zoom. */
  readonly #bar: HTMLDivElement;
  readonly #back: HTMLButtonElement;
  readonly #labels: UseLabels | undefined;

  /** `marks` stays in place over the board, `world` moves with it; with no labels, nothing shows. */
  constructor(
    marks: HTMLElement,
    world: HTMLElement,
    labels: UseLabels | undefined,
    stop: () => void,
  ) {
    this.#labels = labels;
    this.#useAt = document.createElement("div");
    this.#useAt.style.cssText = "position:absolute;display:none;pointer-events:none";
    this.#use = document.createElement("button");
    this.#use.type = "button";
    this.#use.dataset.screenUse = "";
    // A constant size whatever the zoom, above the screen's corner.
    this.#use.style.cssText =
      "position:absolute;right:0;bottom:100%;transform-origin:100% 100%;transform:scale(var(--inv,1));margin-bottom:calc(4px * var(--inv,1));pointer-events:auto;display:flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:var(--radius-control);background:var(--foreground);color:var(--background);cursor:var(--cursor-pointer)";
    this.#use.addEventListener("click", () => stop());
    // Pressed, it is the control's own: the canvas under it takes no press of it for a selection.
    this.#use.addEventListener("pointerdown", (event) => event.stopPropagation());
    this.#useAt.append(this.#use);
    this.#bar = document.createElement("div");
    this.#bar.dataset.screenBar = "";
    this.#bar.style.cssText =
      "position:absolute;bottom:76px;left:50%;transform:translateX(-50%);display:none;align-items:center;gap:4px;padding:4px;border-radius:var(--radius-control);background:var(--foreground);color:var(--background);pointer-events:auto;font:500 13px/1 var(--font-sans,system-ui);white-space:nowrap;box-shadow:var(--shadow-raised,none)";
    const control =
      "display:flex;align-items:center;gap:8px;height:28px;padding:0 10px;border:0;border-radius:var(--radius-control);background:transparent;color:inherit;font:inherit;cursor:var(--cursor-pointer)";
    this.#back = document.createElement("button");
    this.#back.type = "button";
    this.#back.dataset.screenBack = "";
    this.#back.style.cssText = control;
    this.#back.addEventListener("click", () => stop());
    this.#back.addEventListener("pointerdown", (event) => event.stopPropagation());
    this.#bar.append(this.#back);
    marks.append(this.#bar);
    world.append(this.#useAt);
  }

  hide(): void {
    this.#useAt.style.display = "none";
    this.#bar.style.display = "none";
  }

  /** The screen in use, whose corner a warning's mark may stand in. */
  show(e: ScreenBox, isWarned: boolean): void {
    const useLabels = this.#labels;
    if (!useLabels) {
      this.hide();
      return;
    }
    place(this.#useAt, e);
    this.#useAt.style.display = "";
    this.#use.title = useLabels.stop;
    this.#use.setAttribute("aria-label", useLabels.stop);
    this.#use.replaceChildren(glyph(STOP_GLYPH));
    // Beside the mark of what its drawing could not show whole, which stands in the same corner.
    this.#use.style.right = isWarned ? "calc(28px * var(--inv,1))" : "0";
    const { back, escape: key } = useLabels;
    this.#bar.style.display = "flex";
    this.#back.replaceChildren(glyph(STOP_GLYPH), back, keyHint(key));
  }

  /** The screen in use moved, or was resized. */
  follow(e: ScreenBox): void {
    place(this.#useAt, e);
  }

  holds(target: Node): boolean {
    return this.#use.contains(target) || this.#useAt.contains(target) || this.#bar.contains(target);
  }
}
