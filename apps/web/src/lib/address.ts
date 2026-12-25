/**
 * A screen's address query. A value the screen leaves out is given as `undefined`.
 * Returns `undefined` when nothing is left: next-intl writes an empty query as a bare `?`.
 */
export function queryOf(
  values: Record<string, string | undefined>,
): Record<string, string> | undefined {
  const query = Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  return Object.keys(query).length > 0 ? query : undefined;
}
