#!/usr/bin/env bun
/**
 * Lists, or with `--drop` drops, the suite databases of removed worktrees, which nothing else drops.
 * Another clone on the same server has worktrees this one does not list, so it lists before it drops.
 */

import { databasesOn, dropSuiteDatabase, orphanedSuiteDatabases } from "@app/tooling/databases";
import { git } from "@app/tooling/lib";

async function main(): Promise<number> {
  const source = process.env.DATABASE_URL;
  if (!source) {
    console.error("FAIL   DATABASE_URL is not set: the suites' databases are on its server.");
    return 1;
  }
  const url = new URL(source);
  const roots = git(["worktree", "list", "--porcelain"])
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
  const orphans = orphanedSuiteDatabases(await databasesOn(url), url.pathname.slice(1), roots);
  if (orphans.length === 0) {
    console.log("OK     no suite database outlives its worktree");
    return 0;
  }
  const drop = Bun.argv.includes("--drop");
  for (const name of orphans) {
    if (drop) {
      const target = new URL(url);
      target.pathname = `/${name}`;
      await dropSuiteDatabase(target);
    }
    console.log(`${drop ? "DROP  " : "ORPHAN"} ${name}`);
  }
  if (!drop) console.log("       bun run db:clean-suites --drop drops them");
  return 0;
}

if (import.meta.main) process.exit(await main());
