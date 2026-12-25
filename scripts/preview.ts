#!/usr/bin/env bun
/**
 * Serves the web app's production build for a person to click through, since `bun dev` shows
 * dev-only overlays. It uses free ports of its own, so it runs beside `bun dev` and the suites.
 * `--fresh` serves a recreated database of its own, and `--seed` then fills it with the demo data.
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { previewDatabaseFor, recreateDatabase } from "@app/tooling/databases";
import { ROOT, runTurbo, spawnInherit, startInherit } from "@app/tooling/lib";
import { startStorageStandIn } from "@app/tooling/storage-stand-in";
import { standInStorageEnv } from "@app/tooling/storage-stand-in-env";
import { availablePort } from "./ports";
import { PEOPLE, seedApp } from "./seed";

const args = Bun.argv.slice(2);
const fresh = args.includes("--fresh");
const seeded = args.includes("--seed");
if (seeded && !fresh) {
  console.error(
    "FAIL   --seed needs --fresh: a seed goes to the preview's own database, never .env's.",
  );
  process.exit(1);
}

const WEB_PORT = process.env.PREVIEW_WEB_PORT || String(await availablePort(3200));
const API_PORT =
  process.env.PREVIEW_API_PORT || String(await availablePort(3201, [Number(WEB_PORT)]));
const WORKER_PORT =
  process.env.PREVIEW_WORKER_PORT ||
  String(await availablePort(3202, [Number(WEB_PORT), Number(API_PORT)]));
// The screens' own origin, which the API serves on a port of its own, and the object store its
// files live in: a stand-in in memory, since no MinIO runs here (`packages/tooling/storage-stand-in.ts`).
const taken = [Number(WEB_PORT), Number(API_PORT), Number(WORKER_PORT)];
const SCREENS_PORT = process.env.PREVIEW_SCREENS_PORT || String(await availablePort(3203, taken));
const STORAGE_PORT =
  process.env.PREVIEW_STORAGE_PORT ||
  String(await availablePort(3205, [...taken, Number(SCREENS_PORT)]));
const WEB_URL = `http://localhost:${WEB_PORT}`;
const API_URL = `http://localhost:${API_PORT}`;

/** A second fresh preview would recreate the database the first one serves. */
function claimFreshPreview(): void {
  const file = `${ROOT}/.work/preview.pid`;
  const held = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
  if (held && held !== process.pid && running(held)) {
    console.error(
      `FAIL   a fresh preview already runs in this worktree (pid ${held}); stop it first.`,
    );
    process.exit(1);
  }
  mkdirSync(`${ROOT}/.work`, { recursive: true });
  writeFileSync(file, String(process.pid));
  process.on("exit", () => {
    if (existsSync(file) && Number(readFileSync(file, "utf8")) === process.pid) rmSync(file);
  });
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function freshDatabase(): Promise<string | null> {
  if (!fresh) return null;
  claimFreshPreview();
  const source = process.env.DATABASE_URL;
  if (!source) {
    console.error("FAIL   DATABASE_URL is not set: the preview's database is derived from it.");
    process.exit(1);
  }
  const url = previewDatabaseFor(source, ROOT);
  await recreateDatabase(url);
  const migrated = await spawnInherit([process.execPath, "run", "db:migrate"], {
    env: { ...process.env, DATABASE_URL: url.toString() },
  });
  if (migrated !== 0) {
    console.error(`FAIL   could not migrate ${url.pathname.slice(1)}`);
    process.exit(1);
  }
  return url.toString();
}

const DATABASE_URL = (await freshDatabase()) ?? process.env.DATABASE_URL;
const AUTH_TEST_OTP = process.env.AUTH_TEST_OTP || (fresh ? "123456" : undefined);

// A fresh preview sends no mail, so its codes go to the API's log.
// The seed's platform admin joins `ADMIN_EMAILS`, the app's one way to grant that role.
const { RESEND_API_KEY: _mailKey, ...parent } = process.env;
const freshOnly = fresh
  ? {
      ADMIN_EMAILS: [process.env.ADMIN_EMAILS, PEOPLE.platformAdmin.email]
        .filter(Boolean)
        .join(","),
    }
  : { RESEND_API_KEY: _mailKey };

// The API runs in development mode, since a production API refuses a laptop's configuration.
const shared = {
  ...parent,
  ...freshOnly,
  DATABASE_URL,
  AUTH_TEST_OTP,
  WEB_PORT,
  API_PORT,
  NEXT_PUBLIC_APP_URL: WEB_URL,
  API_URL,
  BETTER_AUTH_URL: WEB_URL,
  SCREENS_ORIGIN: `http://localhost:${SCREENS_PORT}`,
  SCREENS_PORT,
  ...standInStorageEnv(Number(STORAGE_PORT)),
};
startStorageStandIn(Number(STORAGE_PORT));

// Built with the URL it is served on, since Next inlines `NEXT_PUBLIC_APP_URL` at build time.
// Served from a copy, so the end-to-end suite rebuilding `apps/web/.next` does not break it.
const served = mkdtempSync(join(tmpdir(), "preview-"));
process.on("exit", () => rmSync(served, { recursive: true, force: true }));
if ((await runTurbo(["run", "build"], { NEXT_PUBLIC_APP_URL: WEB_URL })) !== 0) {
  console.error("FAIL   build failed; nothing to preview.");
  process.exit(1);
}
cpSync(`${ROOT}/apps/web/.next/standalone`, served, { recursive: true });

const api = startInherit(["bun", "src/index.ts"], {
  cwd: `${ROOT}/apps/api`,
  env: { ...shared, NODE_ENV: "development", PORT: API_PORT },
});

const worker = startInherit(["bun", "src/jobs/start.ts"], {
  cwd: `${ROOT}/apps/api`,
  env: { ...shared, NODE_ENV: "development", WORKER_PORT },
});

// With a fixed sign-in code the web listens on the loopback alone, as the API and the worker
// then do (`listenHostname`): its dev sign-in page shows the code. Next's standalone server
// reads `HOSTNAME`, 0.0.0.0 by default. `localhost`, never `127.0.0.1`: Next's middleware
// renames a loopback host `localhost`, and a rewrite whose origin differs from the listening
// one is proxied, so every localized pathname redirected to itself.
const web = startInherit(["node", "apps/web/server.js"], {
  cwd: served,
  env: {
    ...shared,
    NODE_ENV: "production",
    PORT: WEB_PORT,
    ...(AUTH_TEST_OTP ? { HOSTNAME: "localhost" } : {}),
  },
});

console.log(
  `\nOK     preview on ${WEB_URL}  (api ${API_URL}, screens http://localhost:${SCREENS_PORT}, worker http://localhost:${WORKER_PORT}/health)`,
);
console.log(
  AUTH_TEST_OTP
    ? `       sign in with any email; the code is ${AUTH_TEST_OTP}\n`
    : "       AUTH_TEST_OTP is not set: the sign-in code is printed in the API log\n",
);

async function answers(url: string): Promise<boolean> {
  for (let tries = 0; tries < 120; tries++) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(500);
  }
  return false;
}

if (seeded && AUTH_TEST_OTP) {
  const up = (await answers(`${API_URL}/health`)) && (await answers(`${WEB_URL}/`));
  const code = up
    ? await seedApp(WEB_URL, AUTH_TEST_OTP).catch((error) => {
        console.error(`FAIL   the seed: ${error instanceof Error ? error.message : error}`);
        return 1;
      })
    : 1;
  if (!up) console.error("FAIL   the apps did not answer within a minute; nothing seeded.");
  if (code !== 0) {
    for (const server of [api, worker, web]) server.kill();
    process.exit(code);
  }
  console.log(`\nOK     seeded; walk it at ${WEB_URL}\n`);
}

// One server down is the preview down: the others stop with it.
await Promise.race([api.exited, worker.exited, web.exited]);
for (const server of [api, worker, web]) server.kill();
await Promise.all([api.exited, worker.exited, web.exited]);
