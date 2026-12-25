/**
 * What changed between two answers of one read, said in the answer's own shape: a sealed read
 * (`WriteContract.sealed`) asked with the seal of an answer still held answers this in place of the
 * whole, and the client rebuilds the new answer from the one it holds (`rowsPatch`), then checks it
 * against the new seal. A board of a thousand screens read again after one gesture is then a few
 * kilobytes, where the whole is a megabyte and more.
 *
 * Three forms, by what the value is:
 * - `put`: the value replaced whole;
 * - `at`: an object, by the members that changed; `keys` names every member in order where the
 *   members themselves are not the base's;
 * - `rows`: a list of rows, each an object with a string `id` no other row has: the rows new or
 *   changed, whole; `drop` the ids gone; `add` the id of each row that is new, or that changed and
 *   moved with it (a list kept in the order of what its rows say), with the id it stands after
 *   (null for the first); `ids` every id in order, in place of `drop` and `add`, where rows that
 *   did not change moved too.
 *
 * Both functions keep the order of an object's members and of a list's rows as the new answer has
 * them: the rebuilt answer serialises as the server's did, which is what its seal is read from.
 */
export type RowsDelta =
  | { put: unknown }
  | { at: Record<string, RowsDelta>; keys?: string[] }
  | {
      rows: unknown[];
      drop?: string[];
      add?: [id: string, after: string | null][];
      ids?: string[];
    };

/** The name a sealed read is asked by for this form (`A-IM`) and answers it under (`IM`), with 226. */
export const ROWS_DELTA = "rows";

type Row = Record<string, unknown> & { id: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A list as rows: every element an object with a string `id`, no id twice; null for any other. */
function rowsOf(value: unknown): Row[] | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  for (const row of value) {
    if (!isObject(row) || typeof row.id !== "string" || ids.has(row.id)) return null;
    ids.add(row.id);
  }
  return value as Row[];
}

/** The base's order, less what left and what is placed anew, each of these put after the one named. */
function placed(
  ids: readonly string[],
  drop: readonly string[],
  add: readonly (readonly [string, string | null])[],
): string[] {
  const gone = new Set([...drop, ...add.map(([id]) => id)]);
  const order = ids.filter((id) => !gone.has(id));
  for (const [id, after] of add) order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, id);
  return order;
}

/** What `next` says that `base` does not; null where they say the same. */
export function rowsDiff(base: unknown, next: unknown): RowsDelta | null {
  const [held, now] = [rowsOf(base), rowsOf(next)];
  if (held && now) {
    const said = new Map(held.map((row) => [row.id, JSON.stringify(row)]));
    const stays = new Set(now.map((row) => row.id));
    const rows = now.filter((row) => said.get(row.id) !== JSON.stringify(row));
    const drop = held.filter((row) => !stays.has(row.id)).map((row) => row.id);
    const ids = held.map((row) => row.id);
    // Where each row placed anew stands: the new ones alone, then every row sent with them, for a
    // list whose order follows what its rows say.
    const sent = new Set(rows.map((row) => row.id));
    for (const moves of [(id: string) => !said.has(id), (id: string) => sent.has(id)]) {
      const add: [string, string | null][] = [];
      now.forEach((row, at) => {
        if (moves(row.id)) add.push([row.id, at === 0 ? null : (now[at - 1] as Row).id]);
      });
      const order = placed(ids, drop, add);
      if (order.length !== now.length || order.some((id, at) => id !== now[at]?.id)) continue;
      if (rows.length === 0 && drop.length === 0) return null;
      return { rows, ...(drop.length > 0 ? { drop } : {}), ...(add.length > 0 ? { add } : {}) };
    }
    return { rows, ids: now.map((row) => row.id) };
  }
  if (isObject(base) && isObject(next)) {
    const at: Record<string, RowsDelta> = {};
    for (const key of Object.keys(next)) {
      const changed = key in base ? rowsDiff(base[key], next[key]) : { put: next[key] };
      if (changed) at[key] = changed;
    }
    const [before, after] = [Object.keys(base), Object.keys(next)];
    const sameKeys = before.length === after.length && before.every((key, n) => key === after[n]);
    if (sameKeys && Object.keys(at).length === 0) return null;
    return { at, ...(sameKeys ? {} : { keys: after }) };
  }
  return JSON.stringify(base) === JSON.stringify(next) ? null : { put: next };
}

/**
 * The new answer, from the one held and what changed. Throws where the delta does not fit what is
 * held (a base that is not the one it was made from): the caller then reads the answer whole.
 */
export function rowsPatch(base: unknown, delta: RowsDelta): unknown {
  if ("put" in delta) return delta.put;
  if ("rows" in delta) {
    const held = rowsOf(base);
    const sent = rowsOf(delta.rows);
    if (!held || !sent) throw new Error("A delta of rows fits a list of rows alone");
    const byId = new Map([...held, ...sent].map((row) => [row.id, row]));
    const ids =
      delta.ids ??
      placed(
        held.map((row) => row.id),
        delta.drop ?? [],
        delta.add ?? [],
      );
    return ids.map((id) => {
      const row = byId.get(id);
      if (!row) throw new Error("A delta names a row neither held nor sent");
      return row;
    });
  }
  if (!isObject(base)) throw new Error("A delta of members fits an object alone");
  const next: Record<string, unknown> = {};
  for (const key of delta.keys ?? Object.keys(base)) {
    const changed = delta.at[key];
    if (key in base) next[key] = changed ? rowsPatch(base[key], changed) : base[key];
    else if (changed && "put" in changed) next[key] = changed.put;
    else throw new Error("A delta names a member neither held nor sent");
  }
  return next;
}
