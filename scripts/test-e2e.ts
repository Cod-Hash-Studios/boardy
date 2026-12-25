#!/usr/bin/env bun
/**
 * Runs the end-to-end suite on a fresh database and free ports of its own, so no earlier run,
 * other branch or other worktree reaches its verdict.
 * It builds with the same environment as `bun run verify`, so after a verify both builds are cache hits.
 * Arguments go to Playwright; `--build-only` builds and stops.
 */

import { randomBytes } from "node:crypto";
import { e2eDatabaseFor, recreateDatabase } from "@app/tooling/databases";
import { ROOT, runTurbo, spawnInherit } from "@app/tooling/lib";
import { startServices } from "@app/tooling/services";
import { startStorageStandIn } from "@app/tooling/storage-stand-in";
import { availablePort, waitForPorts } from "./ports";

/** The same for every run whichever port serves it, so one build serves every run. */
export const SUITE_BUILD_ENV = {
  NEXT_PUBLIC_APP_URL: "http://localhost:3100",
  /** Points at a Sentry stand-in on a fixed port, so nothing leaves the machine. */
  NEXT_PUBLIC_SENTRY_DSN: "http://publickey@127.0.0.1:3104/42",
  /** Turns analytics on against a PostHog stand-in. Every spec but the analytics one has refused consent. */
  NEXT_PUBLIC_POSTHOG_KEY: "phc_e2e_stand_in",
} as const;

/** A fixed port the suite's other ports never take. */
export const POSTHOG_STAND_IN_PORT = 3105;

export const SENTRY_STAND_IN_PORT = Number(new URL(SUITE_BUILD_ENV.NEXT_PUBLIC_SENTRY_DSN).port);

export function phases(args: readonly string[]): {
  endToEnd: boolean;
  whole: boolean;
} {
  const buildOnly = args.includes("--build-only");
  return { endToEnd: !buildOnly, whole: args.length === 0 };
}

export function suiteEnvironment(
  run: {
    database: URL;
    web: number;
    api: number;
    resend: number;
    storage?: number;
    screens?: number;
    worker?: number;
  },
  parent: Record<string, string | undefined> = process.env,
): Record<string, string | undefined> {
  const locale = parent.LC_ALL || parent.LC_CTYPE || parent.LANG || "";
  return {
    ...parent,
    // Chromium names what it downloads « download » in a locale that cannot write the name: a board's
    // export has a « · » in its own, and a bare machine's locale is C.
    LC_ALL: /utf-?8/i.test(locale) ? parent.LC_ALL : "C.UTF-8",
    E2E_DATABASE_URL: run.database.toString(),
    E2E_WEB_PORT: String(run.web),
    E2E_API_PORT: String(run.api),
    E2E_RESEND_PORT: String(run.resend),
    ...(run.storage ? { E2E_STORAGE_PORT: String(run.storage) } : {}),
    ...(run.screens ? { E2E_SCREENS_PORT: String(run.screens) } : {}),
    ...(run.worker ? { E2E_WORKER_PORT: String(run.worker) } : {}),
    E2E_AUTH_SECRET: runSecret(),
    E2E_MONITOR_TOKEN: runSecret(),
    E2E_MONITOR_STATS_KEY: runSecret(),
    E2E_APP_URL: SUITE_BUILD_ENV.NEXT_PUBLIC_APP_URL,
    E2E_SENTRY_DSN: SUITE_BUILD_ENV.NEXT_PUBLIC_SENTRY_DSN,
    E2E_POSTHOG_HOST: `http://127.0.0.1:${POSTHOG_STAND_IN_PORT}`,
    E2E_POSTHOG_KEY: SUITE_BUILD_ENV.NEXT_PUBLIC_POSTHOG_KEY,
    AUTH_TEST_OTP: SUITE_OTP,
  };
}

async function main(): Promise<number> {
  const args = Bun.argv.slice(2);
  const run = phases(args);
  const source = process.env.DATABASE_URL;
  if (!source && run.endToEnd) {
    console.error("FAIL   DATABASE_URL is not set: the suite's database is derived from it.");
    return 1;
  }
  const built = await runTurbo(["run", "build"], SUITE_BUILD_ENV);
  if (built !== 0 || !run.endToEnd) return built;
  const down = await startServices(source as string);
  if (down) {
    console.error(`FAIL   ${down}`);
    return 1;
  }
  const url = e2eDatabaseFor(source as string, ROOT);
  const name = url.pathname.slice(1);
  await recreateDatabase(url);

  const standIns = [SENTRY_STAND_IN_PORT, POSTHOG_STAND_IN_PORT];
  // Fixed by the build: waited for while another run, or any process, holds one.
  await waitForPorts(standIns);
  const web = await availablePort(3100, standIns);
  const api = await availablePort(3101, [web, ...standIns]);
  const resend = await availablePort(3103, [web, api, ...standIns]);
  // The screens' own origin, which the API serves, and the store their files live in.
  const screens = await availablePort(3106, [web, api, resend, ...standIns]);
  const storage = await availablePort(3107, [web, api, resend, screens, ...standIns]);
  // The worker draws screens' images and exports (`screens`' jobs) during the run.
  const worker = await availablePort(3108, [web, api, resend, screens, storage, ...standIns]);
  const store = startStorageStandIn(storage);
  console.log(
    `OK     the end-to-end suite runs on ${url.host}/${name}, web :${web}, api :${api}, mail :${resend}, screens :${screens}, store :${storage}, worker :${worker}`,
  );
  // The parent environment wins over the `--env-file` of the web app's script.
  const playwright = ["bun", "run", "test:e2e", ...endToEndArguments(args)];
  const endToEnd = await spawnInherit(playwright, {
    cwd: `${ROOT}/apps/web`,
    env: suiteEnvironment({ database: url, web, api, resend, storage, screens, worker }),
  });
  store.stop(true);
  if (endToEnd !== 0 || !run.whole) return endToEnd;
  return endToEnd;
}

/** Adds `--retries=0` to a `--repeat-each` run, since a retry would pass the flake the repetition hunts. */
export function endToEndArguments(args: readonly string[]): string[] {
  const repeats = args.some((arg) => arg === "--repeat-each" || arg.startsWith("--repeat-each="));
  const retries = args.some((arg) => arg === "--retries" || arg.startsWith("--retries="));
  return repeats && !retries ? [...args, "--retries=0"] : [...args];
}

/** Must equal `TEST_OTP` in `e2e/helpers.ts`. */
const SUITE_OTP = "123456";

/** Every 0 is written g, so no placeholder `parseEnv()` refuses, like `0000`, can appear. */
export function runSecret(): string {
  return randomBytes(48).toString("hex").replaceAll("0", "g");
}

if (import.meta.main) process.exit(await main());
