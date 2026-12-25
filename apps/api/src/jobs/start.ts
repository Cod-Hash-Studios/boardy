import { runChildren } from "../common/children";

/**
 * The worker's command: the jobs and pg-boss's maintenance, each a child of this process, itself run
 * by `tini`, which buries the dead processes a browser leaves.
 *
 * `DATABASE_MIGRATION_URL` goes to the supervisor alone (`./supervise.ts`), so no job body runs
 * where `process.env` holds the schema owner's role. It is no boundary against reading files:
 * `/proc/1/environ` still holds it. When either child ends, the other is stopped, and the host
 * restarts both.
 *
 *   bun src/jobs/start.ts --watch      # dev, from apps/api (`bun dev` runs it): each child reloads
 *   tini -s -- bun dist/jobs/start.js  # production bundle
 */
const extension = import.meta.path.endsWith(".ts") ? "ts" : "js";
const entry = (file: string) => `${import.meta.dir}/${file}.${extension}`;

const { DATABASE_MIGRATION_URL: _supervisorOnly, ...working } = process.env;
process.exit(
  await runChildren(
    [
      { path: entry("worker"), env: working },
      { path: entry("supervise"), env: process.env },
    ],
    process.argv.includes("--watch") ? ["--watch"] : [],
  ),
);
