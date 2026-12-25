#!/usr/bin/env bun
/**
 * pg-boss's dashboard on the local database, at http://127.0.0.1:3004
 * (`bun run jobs:dashboard` from the root).
 *
 * A development tool: loopback only, refused in production. It connects as
 * the schema owner. A staging that wants it puts it behind its own access control.
 */
import { dirname, join } from "node:path";
import { JOBS_SCHEMA } from "../src/integrations/pg-boss";

if (process.env.NODE_ENV === "production")
  throw new Error("jobs:dashboard is a development tool: it refuses NODE_ENV=production.");
const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
if (!url) throw new Error("jobs:dashboard reads DATABASE_URL from the root's .env: none is set.");

const port = process.env.JOBS_DASHBOARD_PORT || "3004";
// Resolved from here, since no `.bin` is on the PATH when run directly.
const cli = join(
  dirname(Bun.resolveSync("@pg-boss/dashboard/package.json", import.meta.dir)),
  "bin/cli.js",
);
const dashboard = Bun.spawn([process.execPath, cli], {
  env: {
    ...process.env,
    DATABASE_URL: url,
    PGBOSS_SCHEMA: JOBS_SCHEMA,
    HOST: "127.0.0.1",
    PORT: port,
  },
  stdio: ["inherit", "inherit", "inherit"],
});
console.log(`The jobs' dashboard: http://127.0.0.1:${port}`);
process.on("SIGINT", () => dashboard.kill("SIGINT"));
process.exit(await dashboard.exited);
