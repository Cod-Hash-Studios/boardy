import { applyChanges } from "./apply";
import type { PageChange } from "./changes";
import type { ApplyResult, PageSnapshot, PageStore } from "./page-store";

/** Holds a page in memory: the tests' and the bench's. */
export class MemoryPageStore implements PageStore {
  #snapshot: PageSnapshot;
  readonly #listeners = new Set<() => void>();
  /** Every batch applied, in order: what a server-backed store would have sent. */
  readonly sent: (readonly PageChange[])[] = [];

  constructor(snapshot: PageSnapshot) {
    this.#snapshot = snapshot;
  }

  read = (): PageSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  apply = (changes: readonly PageChange[]): ApplyResult => {
    const result = applyChanges(this.#snapshot, changes);
    if (result.applied.length === 0) return result;
    this.#snapshot = result.snapshot;
    this.sent.push(result.applied);
    for (const listener of this.#listeners) listener();
    return result;
  };
}
