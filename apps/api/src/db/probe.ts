/**
 * A health probe whose result is reused for `ttlMs`. Callers during a query
 * share it, so a burst costs one query. The clock is a parameter for tests.
 */
export function createProbe(
  query: () => Promise<unknown>,
  ttlMs: number,
  now: () => number = Date.now,
): { ping(): Promise<boolean>; reset(): void } {
  let last: { at: number; ok: boolean } | undefined;
  let inFlight: Promise<boolean> | undefined;

  async function run(): Promise<boolean> {
    try {
      await query();
      return true;
    } catch {
      return false;
    }
  }

  return {
    async ping() {
      if (last && now() - last.at < ttlMs) return last.ok;
      inFlight ??= run().then((ok) => {
        last = { at: now(), ok };
        inFlight = undefined;
        return ok;
      });
      return inFlight;
    },
    reset() {
      last = undefined;
      inFlight = undefined;
    },
  };
}
