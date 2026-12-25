import type { Rect } from "./changes";
import { ElementOutlines, type Outlined, type ScreenElements } from "./element-outlines";

/** What is outlined of the screens' pages, drawn over them, and what the board was told of it. */
export class PageOutlines {
  /** What is outlined of a screen's page, drawn over it by the board (BRD-50). */
  readonly #outlines: ElementOutlines;
  /** What was last told of each screen's elements, while there is any. */
  readonly #elements = new Map<string, ScreenElements>();
  readonly #tell: (id: string, elements: ScreenElements) => void;

  /** `standing`: where a screen whose page shows stands; `tell` hears each change of its elements. */
  constructor(
    host: HTMLElement,
    standing: (id: string) => Rect | null,
    tell: (id: string, elements: ScreenElements) => void,
  ) {
    this.#outlines = new ElementOutlines(host, standing);
    this.#tell = tell;
  }

  /** What a page says is outlined in it, as far as it is believed: under the pointer, selected. */
  show(
    id: string,
    { sha256, at, hover, selected }: Outlined,
    { isAimed, isPicked }: { isAimed: boolean; isPicked: boolean },
  ): void {
    if (isAimed) this.#outlines.hover(id, hover);
    if (isPicked) this.#outlines.select(id, selected);
    this.#tellElements(id, {
      sha256: sha256 ?? undefined,
      hover: isAimed ? at.hover : null,
      selected: isPicked ? at.selected : [],
    });
  }

  /** What was last told of a screen's elements, if there is any. */
  of(id: string): ScreenElements | undefined {
    return this.#elements.get(id);
  }

  /** A screen moved or was resized, or its page hidden or shown. */
  follow(id: string): void {
    this.#outlines.follow(id);
  }

  /** What is selected in a screen drawn no more, though nobody let go of it. */
  hideSelected(id: string): void {
    this.#outlines.select(id, null);
  }

  #tellElements(id: string, now: Partial<ScreenElements>): void {
    const was = this.#elements.get(id);
    const { sha256, hover, selected } = { hover: null, selected: [], ...was, ...now };
    const file = sha256 ?? was?.sha256;
    const isNone = hover === null && selected.length === 0;
    if (!file || (!was && isNone)) return;
    const next = { sha256: file, hover, selected };
    if (JSON.stringify(next) === JSON.stringify(was)) return;
    if (isNone) this.#elements.delete(id);
    else this.#elements.set(id, next);
    this.#tell(id, next);
  }

  unhover(id: string): void {
    this.#outlines.hover(id, null);
    this.#tellElements(id, { hover: null });
  }

  unselect(id: string): void {
    this.#outlines.select(id, null);
    this.#tellElements(id, { selected: [] });
  }

  /** Nothing outlined any more in a screen whose page goes, or loads another document. */
  clear(id: string): void {
    this.unhover(id);
    this.unselect(id);
  }
}
