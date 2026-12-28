import { weakSecret } from "@app/utils/secrets";
import { SECOND } from "@app/utils/time";
import { z } from "zod";
import { createRunner } from "./app";
import { log } from "./log";
import { isPinned, PINNED } from "./pinned";

/** The runner's process: it serves only with a token, the program pinned, and walls that hold. */

const environment = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
  PORT: z.coerce.number().int().positive().default(3004),
  RUNNER_TOKEN: z.string().min(32),
  RUNNER_DATA: z.string().startsWith("/").default("/data"),
  RUNNER_PROGRAM: z.string().startsWith("/").default("/opt/claude/claude"),
  /** Set from the memory a turn was measured to take. */
  RUNNER_TURNS_AT_ONCE: z.coerce.number().int().min(1).max(50).default(2),
});

async function main(): Promise<void> {
  const read = environment.safeParse(process.env);
  if (!read.success) {
    const names = read.error.issues.map(({ path }) => path.join("."));
    return refuse("the runner's environment is not whole", { names });
  }
  const env = read.data;
  if (env.NODE_ENV === "production" && weakSecret(env.RUNNER_TOKEN))
    return refuse("RUNNER_TOKEN is 64 random characters or more", {});
  if (!(await isPinned(env.RUNNER_PROGRAM, PINNED.sum)))
    return refuse("the program is not the one pinned", { version: PINNED.version });
  const runner = createRunner({
    token: env.RUNNER_TOKEN,
    data: env.RUNNER_DATA,
    program: env.RUNNER_PROGRAM,
    turnsAtOnce: env.RUNNER_TURNS_AT_ONCE,
  });
  await runner.sweep();
  if (!(await runner.isWalled())) return refuse("one person's folder is open to another's", {});
  const server = Bun.serve({ port: env.PORT, fetch: runner.app.fetch, idleTimeout: 60 });
  log("info", "runner started", { port: server.port, version: PINNED.version });
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, async () => {
      setTimeout(() => process.exit(0), 5 * SECOND).unref();
      await runner.stop();
      await server.stop(true);
      process.exit(0);
    });
}

function refuse<M extends string>(why: M, fields: Record<string, unknown>): void {
  log("error", "the runner does not start", { why, ...fields });
  process.exitCode = 1;
}

await main();
