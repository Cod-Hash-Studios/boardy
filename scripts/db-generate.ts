#!/usr/bin/env bun
/** Stages the migration folder after generating, since `check:migrations` refuses an unstaged migration. */

import { ROOT, spawnInherit } from "@app/tooling/lib";

const MIGRATIONS = "apps/api/drizzle";

const generated = await spawnInherit(
  [process.execPath, "run", "--filter", "@app/api", "db:generate", ...Bun.argv.slice(2)],
  { cwd: ROOT },
);
if (generated !== 0) process.exit(generated);
process.exit(await spawnInherit(["git", "add", "--", MIGRATIONS], { cwd: ROOT }));
