import { afterAll, describe, expect, it } from "bun:test";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { scratchDirectory } from "@app/testing/files";

/**
 * Each image command run beside stand-ins for its children, which write what they were handed.
 * The schema owner's URL must reach the short-lived or owner-only child alone, never the process
 * that serves people or runs jobs.
 */
// Shared by the file's tests, so it is disposed after them rather than by a scope.
const scratch = await scratchDirectory("api-start-");
afterAll(() => scratch[Symbol.asyncDispose]());

const SRC = join(import.meta.dir, "../../src");
const OWNER = "postgres://owner:secret@db/app";

/**
 * A child that writes the URL it saw, then exits with `status`, or waits for a stop when `null`.
 * One that exits first waits for `siblings` to have written theirs, so the stop it causes cuts none short.
 */
const standIn = (seen: string, status: number | null, siblings: string[]) =>
  `await Bun.write(${JSON.stringify(seen)}, JSON.stringify({ url: process.env.DATABASE_MIGRATION_URL ?? null }));` +
  (status === null
    ? `process.on("SIGTERM", () => process.exit(0)); setInterval(() => {}, 1000);`
    : `for (const file of ${JSON.stringify(siblings)}) while (!(await Bun.file(file).exists())) await Bun.sleep(5);` +
      `process.exit(${status});`);

/** Runs `command` (a path under `src/`) with stand-ins for `children`, and answers what each saw. */
async function run(
  command: string,
  children: Record<string, number | null>,
  { together = false, stop = false }: { together?: boolean; stop?: boolean } = {},
) {
  const dir = join(scratch.path, crypto.randomUUID());
  for (const file of [command, "common/children.ts"]) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await copyFile(join(SRC, file), join(dir, file));
  }
  for (const [child, status] of Object.entries(children)) {
    await mkdir(dirname(join(dir, `${child}.ts`)), { recursive: true });
    const siblings = together
      ? Object.keys(children)
          .filter((other) => other !== child)
          .map((other) => join(dir, `${other}.json`))
      : [];
    await writeFile(
      join(dir, `${child}.ts`),
      standIn(join(dir, `${child}.json`), status, siblings),
    );
  }
  const started = Bun.spawn([process.execPath, join(dir, command)], {
    env: { ...process.env, DATABASE_MIGRATION_URL: OWNER },
    stdio: ["ignore", "ignore", "ignore"],
  });
  // The host's stop, once every child has started.
  if (stop) {
    for (const child of Object.keys(children))
      while (!(await Bun.file(join(dir, `${child}.json`)).exists())) await Bun.sleep(5);
    started.kill("SIGTERM");
  }
  const status = await started.exited;
  const saw: Record<string, number | { url: string | null } | null> = { status };
  for (const child of Object.keys(children)) {
    const file = Bun.file(join(dir, `${child}.json`));
    saw[child] = (await file.exists()) ? ((await file.json()) as { url: string | null }) : null;
  }
  return saw;
}

describe("the API image's command", () => {
  it("hands the schema owner's URL to the migrator alone, then serves without it", async () => {
    expect(await run("start.ts", { "db/migrate": 0, index: 0 })).toEqual({
      status: 0,
      "db/migrate": { url: OWNER },
      index: { url: null },
    });
  });

  it("serves nothing once the migrator failed, and exits with each child's status", async () => {
    expect(await run("start.ts", { "db/migrate": 3, index: 0 })).toMatchObject({
      status: 3,
      index: null,
    });
    expect((await run("start.ts", { "db/migrate": 0, index: 4 })).status).toBe(4);
  });
});

describe("the worker's command", () => {
  it("hands the schema owner's URL to the supervisor alone, never to the jobs, and stops both on the host's stop", async () => {
    expect(
      await run("jobs/start.ts", { "jobs/worker": null, "jobs/supervise": null }, { stop: true }),
    ).toEqual({
      status: 0,
      "jobs/worker": { url: null },
      "jobs/supervise": { url: OWNER },
    });
  });

  it("stops the other child once one ended, and exits with the failed one's status", async () => {
    expect(
      await run("jobs/start.ts", { "jobs/worker": null, "jobs/supervise": 5 }, { together: true }),
    ).toMatchObject({
      status: 5,
      "jobs/worker": { url: null },
    });
    expect(
      (await run("jobs/start.ts", { "jobs/worker": 6, "jobs/supervise": null }, { together: true }))
        .status,
    ).toBe(6);
  });
});
