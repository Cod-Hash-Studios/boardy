/**
 * Silences the console for a suite, so the faults its tests plant bury no real one. No runner
 * tells a hook whether its test failed, so a failure is replayed with its logs by `TEST_LOGS=1`
 * and its seed. A test asserting a log spies on the console, which works on a silenced method too.
 */
export function silenceConsole(): void {
  if (process.env.TEST_LOGS === "1") return;
  for (const method of ["debug", "info", "log", "warn", "error"] as const)
    console[method] = () => {};
}
