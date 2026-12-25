/**
 * What a module keeps in memory outside the query cache and the stores (a board's undo stacks), to
 * forget when the session ends: each registers itself as it loads, so shared code names no module,
 * and one never loaded has nothing to forget. `clearClientState` runs them.
 */
const forgets = new Set<() => void>();

export function forgetAtSessionEnd(forget: () => void): void {
  forgets.add(forget);
}

export function forgetSession(): void {
  for (const forget of forgets) forget();
}
