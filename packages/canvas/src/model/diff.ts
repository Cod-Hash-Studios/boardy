/** Anything the board holds. A record is never changed in place: a change is another record. */
export interface BoardRecord {
  readonly id: string;
  readonly typeName: string;
}

export interface Change<R> {
  readonly before: R;
  readonly after: R;
}

/** What went from one state of a store to another, each record in one of the three at most. */
export interface Diff<R> {
  readonly added: ReadonlyMap<string, R>;
  readonly updated: ReadonlyMap<string, Change<R>>;
  readonly removed: ReadonlyMap<string, R>;
}

/** A diff being gathered. */
export interface OpenDiff<R> extends Diff<R> {
  readonly added: Map<string, R>;
  readonly updated: Map<string, Change<R>>;
  readonly removed: Map<string, R>;
}

export function emptyDiff<R>(): OpenDiff<R> {
  return { added: new Map(), updated: new Map(), removed: new Map() };
}

export function isEmpty(diff: Diff<unknown>): boolean {
  return diff.added.size + diff.updated.size + diff.removed.size === 0;
}

/** The way back. */
export function inverse<R>(diff: Diff<R>): Diff<R> {
  const updated = new Map<string, Change<R>>();
  for (const [id, { before, after }] of diff.updated) {
    updated.set(id, { before: after, after: before });
  }
  return { added: diff.removed, updated, removed: diff.added };
}

/** Adds to `diff` what happened next: a record back to what it was is in it no more. */
export function follow<R extends BoardRecord>(diff: OpenDiff<R>, next: Diff<R>): void {
  const { added, updated, removed } = diff;
  const update = (id: string, before: R, after: R) => {
    if (sameRecord(before, after)) updated.delete(id);
    else updated.set(id, { before, after });
  };
  for (const [id, record] of next.removed) {
    if (added.delete(id)) continue;
    removed.set(id, updated.get(id)?.before ?? record);
    updated.delete(id);
  }
  for (const [id, record] of next.added) {
    const before = removed.get(id);
    if (!before) {
      added.set(id, record);
      continue;
    }
    removed.delete(id);
    update(id, before, record);
  }
  for (const [id, change] of next.updated) {
    const known = updated.get(id);
    if (known) update(id, known.before, change.after);
    else if (added.has(id)) added.set(id, change.after);
    else updated.set(id, change);
  }
}

/**
 * The fields two records differ by, a field one of them lacks included. As `sameRecord`, it is asked
 * of every item at each move of a gesture: no list is made but what is answered.
 */
export function changedFields<R extends BoardRecord>(before: R, after: R): (keyof R)[] {
  const changed: (keyof R)[] = [];
  for (const field in before) {
    if (!(field in after) || !Object.is(before[field], after[field])) changed.push(field);
  }
  for (const field in after) if (!(field in before)) changed.push(field);
  return changed;
}

export function sameRecord<R extends object>(a: R, b: R): boolean {
  if (a === b) return true;
  for (const field in a) if (!(field in b) || !Object.is(a[field], b[field])) return false;
  for (const field in b) if (!(field in a)) return false;
  return true;
}

/** `record`, its `fields` as `from` has them: a field `from` lacks is taken off. */
export function withFieldsOf<R extends BoardRecord>(
  record: R,
  from: R,
  fields: Iterable<keyof R>,
): R {
  const made = { ...record };
  for (const field of fields) {
    if (field in from) made[field] = from[field];
    else delete made[field];
  }
  return made;
}
