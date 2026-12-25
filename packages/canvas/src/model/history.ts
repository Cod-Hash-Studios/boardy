import {
  type BoardRecord,
  type Change,
  changedFields,
  type Diff,
  emptyDiff,
  follow,
  inverse,
  isEmpty,
  type OpenDiff,
  sameRecord,
  withFieldsOf,
} from "./diff";
import type { RecordStore, Source } from "./record-store";

/** Gestures that can be undone: past it, the oldest is forgotten. */
const LIMIT = 100;

/**
 * This person's undo and redo. A step holds what they changed between two marks, field by field.
 * A field someone else changes since leaves every step that holds it, and a record someone else
 * removes or makes again leaves them whole: an undo gives back this person's own changes, never
 * another's. Undoing the making of a record removes it with what others changed in it, and a redo
 * brings both back.
 */
export class History<R extends BoardRecord> {
  readonly #store: RecordStore<R>;
  /** The last one is open to what comes next while `#marked` is false. */
  #done: OpenDiff<R>[] = [];
  #undone: OpenDiff<R>[] = [];
  /** What could be redone when the gesture under way began: its cancelling gives it back. */
  #dropped: OpenDiff<R>[] = [];
  #marked = true;
  readonly #stop: () => void;

  constructor(store: RecordStore<R>) {
    this.#store = store;
    this.#stop = store.listen((diff, source) => this.#hear(diff, source));
  }

  get canUndo(): boolean {
    return this.#done.length > 0;
  }

  get canRedo(): boolean {
    return this.#undone.length > 0;
  }

  /** Begins a gesture: what comes next is undone apart from what came before. */
  mark(): void {
    this.#outsideChange();
    this.#marked = true;
    this.#dropped = [];
  }

  /**
   * Takes back what followed the last mark as if it had never been: it cannot be redone, and what
   * could be before it still can.
   */
  cancel(): void {
    this.#outsideChange();
    const step = this.#marked ? undefined : this.#done.pop();
    this.#marked = true;
    if (step) this.#takeBack(step);
    if (this.#dropped.length > 0) this.#undone = this.#dropped;
    this.#dropped = [];
  }

  /** Undoes all that was changed since the last mark something followed. */
  undo(): void {
    this.#cross(this.#done, this.#undone);
  }

  redo(): void {
    this.#cross(this.#undone, this.#done);
  }

  /** Stops recording. */
  close(): void {
    this.#stop();
  }

  /** Takes the last step of `from` back, and leaves on `to` what takes it back in its turn. */
  #cross(from: OpenDiff<R>[], to: OpenDiff<R>[]): void {
    this.#outsideChange();
    this.#marked = true;
    this.#dropped = [];
    const step = from.pop();
    if (step) to.push(this.#takeBack(step));
  }

  /** Answers what it changed, which takes it back in its turn. */
  #takeBack(step: OpenDiff<R>): OpenDiff<R> {
    const back = inverse(step);
    const made = emptyDiff<R>();
    for (const id of back.removed.keys()) made.removed.set(id, this.#held(id));
    for (const [id, record] of back.added) made.added.set(id, record);
    for (const [id, change] of back.updated) {
      const before = this.#held(id);
      const after = withFieldsOf(before, change.after, changedFields(change.before, change.after));
      made.updated.set(id, { before, after });
    }
    this.#store.transact(() => {
      this.#store.remove(made.removed.keys());
      this.#store.put(made.added.values());
      this.#store.put([...made.updated.values()].map(({ after }) => after));
    }, "history");
    return made;
  }

  #hear(diff: Diff<R>, source: Source): void {
    if (source === "local") this.#record(diff);
    if (source === "remote") {
      this.#done = this.#without(this.#done, diff);
      this.#undone = this.#without(this.#undone, diff);
      this.#dropped = this.#without(this.#dropped, diff);
    }
  }

  #record(diff: Diff<R>): void {
    if (this.#undone.length > 0) this.#dropped = this.#undone;
    this.#undone = [];
    let step = this.#marked ? undefined : this.#done.at(-1);
    if (!step) {
      step = emptyDiff();
      this.#done.push(step);
      if (this.#done.length > LIMIT) this.#done.shift();
      this.#marked = false;
    }
    follow(step, diff);
    if (isEmpty(step)) {
      this.#done.pop();
      this.#marked = true;
    }
  }

  /** The steps, what someone else just changed left out of each; one left empty goes. */
  #without(steps: OpenDiff<R>[], theirs: Diff<R>): OpenDiff<R>[] {
    const last = steps.at(-1);
    for (const step of steps) {
      for (const id of [...theirs.added.keys(), ...theirs.removed.keys()]) {
        step.added.delete(id);
        step.updated.delete(id);
        step.removed.delete(id);
      }
      for (const [id, change] of theirs.updated) {
        const mine = step.updated.get(id);
        if (!mine) continue;
        const left = yielding(mine, change);
        if (sameRecord(left.before, left.after)) step.updated.delete(id);
        else step.updated.set(id, left);
      }
    }
    const kept = steps.filter((step) => !isEmpty(step));
    // The step open to what comes next is gone: what comes next begins another.
    if (steps === this.#done && kept.at(-1) !== last) this.#marked = true;
    return kept;
  }

  #held(id: string): R {
    const record = this.#store.get(id);
    if (!record) throw new Error(`Record ${id} left the board unheard by its history`);
    return record;
  }

  #outsideChange(): void {
    if (this.#store.changing) throw new Error("The history moves between transactions, not in one");
  }
}

/** This person's change, the fields of someone else's no longer a part of it. */
function yielding<R extends BoardRecord>(mine: Change<R>, theirs: Change<R>): Change<R> {
  const fields = changedFields(theirs.before, theirs.after);
  return {
    before: withFieldsOf(mine.before, theirs.after, fields),
    after: withFieldsOf(mine.after, theirs.after, fields),
  };
}
