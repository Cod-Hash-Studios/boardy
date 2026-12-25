#!/usr/bin/env bun
/**
 * Runs the API suite on Postgres with the production driver and pool
 * options: the API's `test` script. It reads the root's `.env`, which Bun
 * would not load from `apps/api`.
 *
 * The database is `TEST_DATABASE_URL`, or one per worktree so two worktrees
 * never empty each other's. It is emptied and migrated on start, hence the
 * required `_test` suffix. Missing Compose services are started first.
 *
 * The migrated database is cloned once per worker, so the files run in parallel.
 */

import {
  apiTestDatabaseFor,
  apiWorkerDatabaseFor,
  cloneDatabase,
  recreateDatabase,
} from "@app/tooling/databases";
import { ROOT, spawnInherit } from "@app/tooling/lib";
import { startServices } from "@app/tooling/services";

/** The workers the suite runs in. */
const WORKERS = 4;

async function main(): Promise<number> {
  const given = process.env.TEST_DATABASE_URL;
  const source = process.env.DATABASE_URL;
  if (!given && !source) {
    console.error("FAIL   neither TEST_DATABASE_URL nor DATABASE_URL is set.");
    return 1;
  }
  const url = given ? new URL(given) : apiTestDatabaseFor(source as string, ROOT);
  if (!url.pathname.endsWith("_test")) {
    console.error(`FAIL   TEST_DATABASE_URL must name a database ending in _test: ${url.pathname}`);
    return 1;
  }
  // Under `test:e2e`, the database answers already.
  const down = await startServices(url.toString());
  if (down) {
    console.error(`FAIL   ${down}`);
    return 1;
  }
  // Only what the runner needs: a root `.env` variable would win over
  // `.env.test`, and a fork's Resend key could send real mail.
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    NODE_ENV: "test",
    TEST_DATABASE_URL: url.toString(),
  };
  // Emptied, then migrated as a new deployment is: the workers' template.
  await recreateDatabase(url);
  const migrated = await spawnInherit(["bun", "tests/helpers/migrate-database.ts"], {
    cwd: `${ROOT}/apps/api`,
    env,
  });
  if (migrated !== 0) return migrated;
  for (let worker = 1; worker <= WORKERS; worker++)
    await cloneDatabase(url, apiWorkerDatabaseFor(url, worker));

  console.log(`OK     running the API suite on ${url.host}${url.pathname}, ${WORKERS} workers`);
  // Extra arguments go to `bun test`, to run part of the suite.
  return spawnInherit(
    [
      "bun",
      "test",
      `--parallel=${WORKERS}`,
      "--no-isolate",
      "--randomize",
      "--bail",
      // Every file's timeout: a preload's holds each worker's first file alone.
      "--timeout=15000",
      // Each test's time, read by `scripts/slow-tests.ts`.
      "--reporter=junit",
      "--reporter-outfile=.test-report.xml",
      ...Bun.argv.slice(2),
    ],
    { cwd: `${ROOT}/apps/api`, env: { ...env, TEST_DATABASE_WORKERS: String(WORKERS) } },
  );
}

if (import.meta.main) process.exit(await main());
