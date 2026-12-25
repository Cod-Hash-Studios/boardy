/**
 * Refuses a schema change without its migration, by running `db:generate` and failing if it wrote anything new.
 * It reads `git status`, since `git diff` does not list a new untracked file.
 * It proves a migration exists, not that it is correct.
 */

import { run as runCaptured } from "@app/tooling/lib";

const MIGRATIONS_DIR = "apps/api/drizzle";

async function run(cmd: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const { code, stdout, stderr } = await runCaptured(cmd);
  return { ok: code === 0, stdout, stderr };
}

/**
 * A failing `git` prints nothing on stdout, which would read as "no changes".
 * The usual cause is "detected dubious ownership" (exit 128) when the checkout
 * belongs to another uid, as in a container that runs as another user.
 */
function requireGit(result: { ok: boolean; stdout: string; stderr: string }, what: string): string {
  if (result.ok) return result.stdout;
  console.error(
    `❌ \`git status\` failed while ${what}, so this check cannot tell whether the migrations are in sync:\n${result.stderr.trim()}\n\nIf that says "dubious ownership", the checkout is owned by a different user than this process.`,
  );
  process.exit(1);
}

const before = requireGit(
  await run(["git", "status", "--porcelain", MIGRATIONS_DIR]),
  "reading the migration folder",
);
// Staged files are what will ship, so they are accepted. In porcelain `XY`, Y is the worktree.
const dirty = before
  .split("\n")
  .filter((line) => line.trim().length > 0)
  .filter((line) => line.startsWith("??") || line[1] !== " ");
if (dirty.length > 0) {
  console.error(
    [
      `❌ ${MIGRATIONS_DIR} has unstaged or untracked changes, and the check reads the staged migrations:`,
      dirty.join("\n"),
      "",
      `   A migration of yours: git add ${MIGRATIONS_DIR} (bun run db:generate stages what it writes).`,
      `   One you do not want: git restore ${MIGRATIONS_DIR} && git clean -fd ${MIGRATIONS_DIR}.`,
    ].join("\n"),
  );
  process.exit(1);
}

// The API's own generate, since the root's stages what it writes and the check must leave the index alone.
const generate = await run(["bun", "run", "--filter", "@app/api", "db:generate"]);
if (!generate.ok) {
  console.error(`❌ drizzle-kit generate failed:\n${generate.stdout}${generate.stderr}`);
  process.exit(1);
}

// Drift is a line `db:generate` just added: a new file, or a staged one it
// rewrote (`A ` becomes `AM`). A migration staged beforehand is not drift.
const lines = (out: string) => out.split("\n").filter((line) => line.trim().length > 0);
const staged = new Set(lines(before));
const after = requireGit(
  await run(["git", "status", "--porcelain", MIGRATIONS_DIR]),
  "comparing the folder after generating",
);
const generated = lines(after).filter((line) => !staged.has(line));
if (generated.length > 0) {
  console.error(
    [
      "❌ The schema changed without its migration.",
      "   One was just generated for you in apps/api/drizzle/ — review it and commit it",
      "   in the same commit as the schema change: a schema change ships with its migration.",
      "",
      generated.join("\n"),
    ].join("\n"),
  );
  process.exit(1);
}

console.log("✅ Schema and migrations are in sync");
