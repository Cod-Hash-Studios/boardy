/*
 * The row a statement returns:
 *
 *     return one(tx.insert(invoices).values(values).returning(), "the invoice was not written");
 *
 * `one` is for a statement that must return a row: none means a broken
 * invariant, so it throws and answers 500. `oneOrNull` leaves absence to the
 * caller, usually a 404. A `queries.ts` throws no error of its own.
 */

/** A fault, never a client's error. */
export class MissingRowError extends Error {
  override name = "MissingRowError";
}

export async function one<Row>(rows: PromiseLike<Row[]> | Row[], missing: string): Promise<Row> {
  const [row] = await rows;
  if (row === undefined) throw new MissingRowError(missing);
  return row;
}

export async function oneOrNull<Row>(rows: PromiseLike<Row[]> | Row[]): Promise<Row | null> {
  const [row] = await rows;
  return row ?? null;
}

/** The one cast a raw `db.execute()` result takes. */
export function rawRows<Row = Record<string, unknown>>(result: readonly object[]): Row[] {
  return [...result] as Row[];
}
