/**
 * A database error's SQLSTATE, on the error or down its `cause` chain, where
 * Drizzle wraps it. Match by code, never by message, which is localised.
 */
export function sqlstateOf(error: unknown): string | null {
  let at = error;
  // Bounded, so a self-referencing cause ends the walk.
  for (let depth = 0; depth < 5 && at instanceof Object; depth += 1) {
    const code = (at as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    at = (at as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * Lock races rather than broken rules, so a retry may pass:
 *
 * - `40P01` deadlock_detected.
 * - `55P03` lock_not_available, past `lock_timeout`.
 * - `40001` serialization_failure.
 *
 * Not `57014` (`statement_timeout`): a slow statement stays slow, a fault to fix.
 */
export const CONTENTION_SQLSTATES: ReadonlySet<string> = new Set(["40P01", "55P03", "40001"]);

export function isContention(error: unknown): boolean {
  const sqlstate = sqlstateOf(error);
  return sqlstate !== null && CONTENTION_SQLSTATES.has(sqlstate);
}
