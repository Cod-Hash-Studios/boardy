import type { ScreenElements } from "../engine/element-outlines";

/** The elements selected in a screen's page, by their places in the version of its file it shows. */
export interface PageSelection {
  sha256: string;
  at: readonly number[];
}

/**
 * What the screens' pages say is outlined in them (BRD-50), kept beside React: the layers read the
 * element under the pointer, which changes at every move, and nothing else is drawn again for it.
 * A page may say anything: a place it gives is looked for in the tree the API read, or is nothing.
 */
export class PageElements {
  readonly #hovers = new Map<string, { sha256: string; at: number }>();
  readonly #selections = new Map<string, PageSelection>();
  readonly #listeners = new Set<() => void>();
  #selectedIn: string | null = null;

  /** The screen some element of is selected. */
  get selectedIn(): string | null {
    return this.#selectedIn;
  }

  hoverIn(screenId: string): { sha256: string; at: number } | undefined {
    return this.#hovers.get(screenId);
  }

  /** None once let go (`at` empty), nothing when none ever was. */
  selectionIn(screenId: string): PageSelection | undefined {
    return this.#selections.get(screenId);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  tell = (screenId: string, { sha256, hover, selected }: ScreenElements): void => {
    if (hover === null) this.#hovers.delete(screenId);
    else {
      const was = this.#hovers.get(screenId);
      if (was?.at !== hover || was.sha256 !== sha256)
        this.#hovers.set(screenId, { sha256, at: hover });
    }
    const was = this.#selections.get(screenId);
    if (was ? !isSelection(was, sha256, selected) : selected.length > 0)
      this.#selections.set(screenId, { sha256, at: selected });
    if (selected.length > 0) this.#selectedIn = screenId;
    else if (this.#selectedIn === screenId) this.#selectedIn = null;
    this.#say();
  };

  /** Another page of the board, whose screens are others. */
  clear(): void {
    this.#hovers.clear();
    this.#selections.clear();
    this.#selectedIn = null;
    this.#say();
  }

  #say(): void {
    for (const listener of this.#listeners) listener();
  }
}

export const isSelection = (
  selection: PageSelection | undefined,
  sha256: string,
  at: readonly number[],
): boolean =>
  selection?.sha256 === sha256 &&
  selection.at.length === at.length &&
  selection.at.every((place, index) => place === at[index]);
