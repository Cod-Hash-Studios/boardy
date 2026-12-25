/** What was made of one thing of a page, and of which. */
interface Made {
  readonly source: { readonly id: string };
}

/**
 * What is made of each thing of a page, kept from one read of it to the next. A page keeps its things
 * in one order, read again or under a hand: each is looked for first where it last was, and a page
 * of thousands of which a few moved is gone through without a search for each.
 */
export class Kept<T extends Made> {
  #all: readonly T[] = [];
  /** Where each is in `#all`. */
  #places: ReadonlyMap<string, number> = new Map();

  get(id: string): T | undefined {
    const at = this.#places.get(id);
    return at === undefined ? undefined : this.#all[at];
  }

  /**
   * Goes through the page's things as they now are. `make` is given what it last made of one, and
   * answers `null` for one it makes nothing of. Answers what was made of those that left.
   */
  update<S extends T["source"]>(
    sources: Iterable<S>,
    make: (source: S, was: T | undefined) => T | null,
  ): T[] {
    const before = this.#all;
    const all: T[] = [];
    let isInOrder = true;
    for (const source of sources) {
      let was = before[all.length];
      if (was?.source.id !== source.id) was = this.get(source.id);
      const made = make(source, was);
      if (!made) continue;
      if (!was || was !== before[all.length]) isInOrder = false;
      all.push(made);
    }
    this.#all = all;
    if (isInOrder && all.length === before.length) return [];
    this.#places = new Map(all.map(({ source }, at) => [source.id, at]));
    return before.filter(({ source }) => !this.#places.has(source.id));
  }
}
