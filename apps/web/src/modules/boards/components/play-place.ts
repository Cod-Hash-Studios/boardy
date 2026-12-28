/** Where the page on show stands: its scroll, the width it is laid in and its whole height, its pixels. */
export interface Standing {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The page on show, for what is laid over it by its own places (PRO-28): the window it is played in,
 * and where it says it stands there. Told by its page, untrusted: it moves what is drawn, no more.
 */
export class PlayPlace {
  /** The window's element, as drawn. */
  window: HTMLElement | null = null;
  /** Scrolls its page there. */
  scroll: ((x: number, y: number) => void) | null = null;
  #standing: Standing | null = null;
  readonly #listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  read = (): Standing | null => this.#standing;

  stands(at: Standing | null): void {
    this.#standing = at;
    for (const listener of this.#listeners) listener();
  }

  hold = (element: HTMLElement | null): void => {
    this.window = element;
    for (const listener of this.#listeners) listener();
  };
}
