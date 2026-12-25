import {
  type BoardRecord,
  type Diff,
  emptyDiff,
  follow,
  inverse,
  isEmpty,
  type OpenDiff,
  sameRecord,
} from "./diff";

/**
 * Who a change comes from: this person's gesture, their undo or redo of one, or what the server
 * told. The first two are the server's to hear of; the first alone can be undone.
 */
export type Source = "local" | "history" | "remote";

export type Listener<R> = (diff: Diff<R>, source: Source) => void;

/**
 * The board's records, by id, changed in transactions alone. A transaction is told once, when it
 * ends, as one diff; one that throws leaves the store as it was and is never told.
 */
export class RecordStore<R extends BoardRecord> {
  readonly #records = new Map<string, R>();
  readonly #listeners = new Set<Listener<R>>();
  /** What each transaction open has changed so far, the outermost first. */
  readonly #open: OpenDiff<R>[] = [];
  #source: Source = "local";
  /** Diffs not yet told, in order: a listener may change the store in its turn. */
  readonly #untold: { diff: Diff<R>; source: Source }[] = [];
  #telling = false;

  get size(): number {
    return this.#records.size;
  }

  /** Whether a transaction is open. */
  get changing(): boolean {
    return this.#open.length > 0;
  }

  get(id: string): R | undefined {
    return this.#records.get(id);
  }

  values(): IterableIterator<R> {
    return this.#records.values();
  }

  /**
   * Runs `change`, whose writes are all kept or, when it throws, all undone. One opened inside
   * another is a part of it, undone alone when it throws and the outer one goes on.
   */
  transact<T>(change: () => T, source: Source = "local"): T {
    if (this.changing && source !== this.#source) {
      throw new Error(`A ${source} change was made inside a ${this.#source} transaction`);
    }
    this.#source = source;
    const diff = emptyDiff<R>();
    this.#open.push(diff);
    let result: T;
    try {
      result = change();
    } catch (error) {
      this.#open.pop();
      this.#write(inverse(diff));
      throw error;
    }
    this.#open.pop();
    const outer = this.#open.at(-1);
    if (outer) follow(outer, diff);
    else if (!isEmpty(diff)) {
      this.#untold.push({ diff, source });
      this.#tell();
    }
    return result;
  }

  /** Adds each record, or puts it in place of the one of its id. */
  put(records: Iterable<R>): void {
    const change = emptyDiff<R>();
    for (const record of records) {
      const before = this.#records.get(record.id);
      if (before && before.typeName !== record.typeName) {
        throw new Error(`Record ${record.id} is a ${before.typeName}, not a ${record.typeName}`);
      }
      if (!before) change.added.set(record.id, record);
      else if (!sameRecord(before, record))
        change.updated.set(record.id, { before, after: record });
    }
    this.#change(change);
  }

  /** Removes the records of these ids; one the store does not hold is passed over. */
  remove(ids: Iterable<string>): void {
    const change = emptyDiff<R>();
    for (const id of ids) {
      const record = this.#records.get(id);
      if (record) change.removed.set(id, record);
    }
    this.#change(change);
  }

  /**
   * Told of each transaction once it has ended, in order. One that throws keeps no other from being
   * told, and changes nothing of what was made: its error comes out of the call that made it.
   * Returns how to stop listening.
   */
  listen(listener: Listener<R>): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #change(change: Diff<R>): void {
    const diff = this.#open.at(-1);
    if (!diff) throw new Error("A record is changed inside transact() alone");
    this.#write(change);
    follow(diff, change);
  }

  #write({ added, updated, removed }: Diff<R>): void {
    for (const id of removed.keys()) this.#records.delete(id);
    for (const [id, record] of added) this.#records.set(id, record);
    for (const [id, { after }] of updated) this.#records.set(id, after);
  }

  #tell(): void {
    if (this.#telling) return;
    this.#telling = true;
    const errors: unknown[] = [];
    for (let next = this.#untold.shift(); next; next = this.#untold.shift()) {
      for (const listener of [...this.#listeners]) {
        try {
          listener(next.diff, next.source);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    this.#telling = false;
    if (errors.length > 0) throw new AggregateError(errors, "A listener of the board failed");
  }
}
