/** `parsed` with each of `keys` set. */
export type WithAll<T, K extends keyof T> = T & { [P in K]-?: NonNullable<T[P]> };

/** "A, B and C". */
const listOf = (names: readonly string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * Variables a feature reads together, all set or none: true when all are, false when none is, and
 * false with a problem pushed when only some are, so a half-configured feature fails at boot.
 * A guard, so the caller reads each variable as set with no cast.
 */
export function allOrNone<T extends object, K extends keyof T & string>(
  parsed: T,
  keys: readonly K[],
  problems: string[],
): parsed is WithAll<T, K> {
  const set = keys.filter((key) => parsed[key] !== undefined && parsed[key] !== null);
  if (set.length > 0 && set.length < keys.length)
    problems.push(`${listOf(keys)} are set together, or none.`);
  return set.length === keys.length;
}
