import type { DrawnWarning } from "@app/types/modules/boards/enums";
import { place, type ScreenBox } from "./screen-box";

/** How long a screen an agent just wrote stays marked as the agent's (BRD-07). */
export const AGENT_MARK_MS = 4000;

/**
 * What a screen's drawing could not show whole, marked beside its name: the engine knows no React,
 * so the board mounts its mark into the host the layer lays, and unmounts it when it goes.
 */
export interface WarningMarks {
  of: (screenId: string) => readonly DrawnWarning[];
  mount: (host: HTMLElement, warnings: readonly DrawnWarning[]) => () => void;
}

/** What stands around one screen. */
interface Around {
  /** The screen's own box, under the canvas. */
  readonly box: HTMLDivElement;
  /** What is drawn around it, above the canvas, in the marks' layer. */
  readonly over: HTMLDivElement;
  /** The mark of what its drawing could not show whole, mounted by the board; null with none. */
  warning: { at: HTMLDivElement; unmount: () => void } | null;
}

/** What is marked around the screens: their drawings' warnings, an agent's write, the size of the one selected. */
export class ScreenMarks {
  readonly #around = new Map<string, Around>();
  readonly #marked = new Map<string, ReturnType<typeof setTimeout>>();
  /** The one screen selected, whose size shows under it, as the artboard draws it. */
  #selected: string | null = null;
  readonly #size: HTMLDivElement;
  readonly #world: HTMLElement;
  readonly #warnings: WarningMarks | undefined;
  readonly #tellMarked: (ids: readonly string[]) => void;

  /** `world` moves with the board; `tellMarked` hears the screens an agent just wrote. */
  constructor(
    world: HTMLElement,
    warnings: WarningMarks | undefined,
    tellMarked: (ids: readonly string[]) => void,
  ) {
    this.#world = world;
    this.#warnings = warnings;
    this.#tellMarked = tellMarked;
    this.#size = document.createElement("div");
    this.#size.dataset.screenSize = "";
    this.#size.style.cssText =
      "position:absolute;left:50%;top:100%;transform-origin:50% 0;transform:translateX(-50%) scale(var(--inv,1));margin-top:calc(6px * var(--inv,1));white-space:nowrap;font:500 11px/1 var(--font-sans,system-ui);font-variant-numeric:tabular-nums;color:var(--info-foreground);background:var(--info);padding:3px 6px;border-radius:var(--radius-item)";
  }

  /** A screen has something around it from now on. */
  add(e: ScreenBox, box: HTMLDivElement): void {
    const over = document.createElement("div");
    over.style.position = "absolute";
    place(over, e);
    this.#world.prepend(over);
    const around: Around = { box, over, warning: null };
    this.#around.set(e.id, around);
    this.#warn(around, e.id);
    if (e.id === this.#selected) this.#showSize(e);
    if (this.#marked.has(e.id)) paintMark(around, true);
  }

  remove(id: string): void {
    const around = this.#around.get(id);
    if (!around) return;
    this.#unmark(around);
    around.over.remove();
    this.#around.delete(id);
  }

  /** A screen moved, or was resized. */
  follow(e: ScreenBox): void {
    const around = this.#around.get(e.id);
    if (!around) return;
    place(around.over, e);
    if (around.warning) place(around.warning.at, e);
    if (e.id === this.#selected) this.#showSize(e);
  }

  /** The one screen selected, or none: its size shows under it (`w × h`, the page's units). */
  select(one: ScreenBox | null): void {
    this.#selected = one?.id ?? null;
    this.#showSize(one);
  }

  #showSize(e: ScreenBox | null): void {
    const around = this.#selected ? this.#around.get(this.#selected) : undefined;
    if (!around || !e) {
      this.#size.remove();
      return;
    }
    this.#size.textContent = `${Math.round(e.w)} × ${Math.round(e.h)}`;
    if (this.#size.parentElement !== around.over) around.over.append(this.#size);
  }

  isWarned(id: string): boolean {
    return !!this.#around.get(id)?.warning;
  }

  /** Shows a screen's warning, or hides it: too small on the display, or far from the view. */
  showWarning(id: string, isShown: boolean): void {
    const warning = this.#around.get(id)?.warning;
    if (warning) warning.at.style.visibility = isShown ? "" : "hidden";
  }

  /** A screen drawn again: its mark follows what the drawing found. */
  rewarn(id: string): void {
    const around = this.#around.get(id);
    if (around) this.#warn(around, id);
  }

  /**
   * Its drawing's warnings, marked at its name's end: of a constant size, and reachable by the pointer
   * for its tooltip in a layer that is not. Laid again when the warnings change.
   */
  #warn(around: Around, screenId: string): void {
    const marks = this.#warnings;
    const warnings = marks?.of(screenId) ?? [];
    this.#unmark(around);
    if (!marks || warnings.length === 0) return;
    // A box of the screen's size in the marks' layer, the host at its name's end.
    const at = document.createElement("div");
    at.style.cssText = around.box.style.cssText;
    // The pointer its screen has, glanced or in use, stays its page's.
    at.style.pointerEvents = "";
    at.dataset.screen = screenId;
    const host = document.createElement("span");
    host.dataset.screenWarning = screenId;
    host.style.cssText =
      "position:absolute;right:0;bottom:100%;transform-origin:100% 100%;transform:scale(var(--inv,1));padding-bottom:3px;pointer-events:auto;line-height:0";
    at.append(host);
    this.#world.append(at);
    around.warning = { at, unmount: marks.mount(host, warnings) };
  }

  #unmark(around: Around): void {
    if (!around.warning) return;
    around.warning.unmount();
    around.warning.at.remove();
    around.warning = null;
  }

  /** An agent's write, marked for a moment by a ring around the screen and beside its name (BRD-07). */
  wrote(id: string): void {
    clearTimeout(this.#marked.get(id));
    this.#marked.set(
      id,
      setTimeout(() => {
        this.#marked.delete(id);
        const current = this.#around.get(id);
        if (current) paintMark(current, false);
        this.#tellMarked([...this.#marked.keys()]);
      }, AGENT_MARK_MS),
    );
    this.#tellMarked([...this.#marked.keys()]);
    const around = this.#around.get(id);
    if (around) paintMark(around, true);
  }

  dispose(): void {
    for (const timer of this.#marked.values()) clearTimeout(timer);
    this.#marked.clear();
    for (const around of this.#around.values()) this.#unmark(around);
    this.#around.clear();
  }
}

/** A ring in a glow that says who wrote, not a decoration: it leaves with the mark. */
function paintMark({ box, over }: Around, on: boolean): void {
  box.dataset.written = on ? "agent" : "";
  over.style.boxShadow = on
    ? "0 0 0 calc(2px * var(--inv, 1)) var(--info), 0 0 calc(32px * var(--inv, 1)) var(--info)"
    : "";
}
