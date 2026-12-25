import type { ApplyResult, PageSnapshot, PageStore } from "../engine/page-store";

/**
 * A page shown and never written: the engine reads it, and a gesture it hands over is passed over
 * whole. Read again (`show`), its screens' addresses are fresh ones, the canvas staying mounted.
 */
export class ShownPage implements PageStore {
  #snapshot: PageSnapshot;
  readonly #listeners = new Set<() => void>();

  constructor(snapshot: PageSnapshot) {
    this.#snapshot = snapshot;
  }

  read = (): PageSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  apply = (): ApplyResult => ({ snapshot: this.#snapshot, applied: [], skipped: [] });

  show(snapshot: PageSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener();
  }
}
