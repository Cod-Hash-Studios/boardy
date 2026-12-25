/**
 * Runs entry files as children of this process, for an image's command that is PID 1: a shell
 * there would ignore `SIGTERM`, so each stop signal is forwarded to every child. Imports nothing,
 * so the parent reads no configuration and opens no connection.
 */

export interface Child {
  /** Absolute. */
  path: string;
  env: Record<string, string | undefined>;
}

/**
 * Starts them together and answers once all ended: the first status that is not 0, else 0. A child
 * stopped by a signal counts as failed. The first to end stops the others, since each needs the rest.
 * `args` go to Bun before the file, such as `--watch`.
 */
export async function runChildren(
  children: readonly Child[],
  args: string[] = [],
): Promise<number> {
  const running = children.map(({ path, env }) =>
    Bun.spawn([process.execPath, ...args, path], {
      stdio: ["inherit", "inherit", "inherit"],
      env,
    }),
  );
  const stopAll = (signal: NodeJS.Signals) => {
    for (const child of running) if (child.exitCode === null) child.kill(signal);
  };
  const term = () => stopAll("SIGTERM");
  const int = () => stopAll("SIGINT");
  process.on("SIGTERM", term);
  process.on("SIGINT", int);
  const statuses = await Promise.all(
    running.map(async (child) => {
      const status = await child.exited;
      stopAll("SIGTERM");
      return child.signalCode && status === 0 ? 1 : status;
    }),
  );
  process.off("SIGTERM", term);
  process.off("SIGINT", int);
  return statuses.find((status) => status !== 0) ?? 0;
}
