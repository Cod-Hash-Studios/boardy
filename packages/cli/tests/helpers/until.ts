/**
 * Waits for a condition the CLI reaches on its own, by its watcher or its room, failing after `ms`:
 * 10 s, since `check:affected` runs these beside the API suite and a loaded machine passed 5 s.
 */
export async function until(
  condition: () => boolean | Promise<boolean>,
  what: string,
  ms = 10_000,
): Promise<void> {
  const end = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error(`Still waiting for ${what} after ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
