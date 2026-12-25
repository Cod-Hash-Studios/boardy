/**
 * Each worktree's suites get their own databases, never shared and never the
 * dev one. A suite empties its database, so its verdict must not depend on
 * another session's rows or migrations.
 */

import { createHash } from "node:crypto";
import postgres from "postgres";

export function worktreeHash(root: string): string {
  return createHash("sha256").update(root).digest("hex").slice(0, 8);
}

export function e2eDatabaseFor(source: string, root: string): URL {
  const url = new URL(source);
  url.pathname = `${url.pathname.replace(/_e2e_[0-9a-f]{8}$/, "")}_e2e_${worktreeHash(root)}`;
  return url;
}

/** Recreated on each `bun run preview --fresh`, so it holds only its own seed. */
export function previewDatabaseFor(source: string, root: string): URL {
  const url = new URL(source);
  url.pathname = `${url.pathname.replace(/_preview_[0-9a-f]{8}$/, "")}_preview_${worktreeHash(root)}`;
  return url;
}

/** The only databases this file may drop. */
const OWNED = /_e2e_[0-9a-f]{8}$|_[0-9a-f]{8}(?:_w\d+)?_test$|_preview_[0-9a-f]{8}$/;

/** The API suite refuses to empty a database whose name does not end in `_test`. */
export function apiTestDatabaseFor(source: string, root: string): URL {
  const url = new URL(source);
  url.pathname = `${url.pathname.replace(/_[0-9a-f]{8}(?:_w\d+)?_test$/, "")}_${worktreeHash(root)}_test`;
  return url;
}

/** Each parallel worker's database is cloned from the suite's migrated one. */
export function apiWorkerDatabaseFor(base: URL | string, worker: number): URL {
  const url = new URL(base);
  url.pathname = url.pathname.replace(/(?:_w\d+)?_test$/, `_w${worker}_test`);
  return url;
}

/** Suite databases whose hash matches no live worktree, left behind by a removed one. */
export function orphanedSuiteDatabases(
  names: readonly string[],
  devName: string,
  roots: readonly string[],
): string[] {
  const live = new Set(roots.map(worktreeHash));
  const dev = devName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const suite = new RegExp(
    `^${dev}(?:_e2e_([0-9a-f]{8})|_([0-9a-f]{8})(?:_w\\d+)?_test|_preview_([0-9a-f]{8}))$`,
  );
  return names
    .filter((name) => {
      const hit = suite.exec(name);
      const hash = hit?.[1] ?? hit?.[2] ?? hit?.[3];
      return hash !== undefined && !live.has(hash);
    })
    .sort();
}

export async function databasesOn(url: URL): Promise<string[]> {
  const names: string[] = [];
  await onServerOf(url, async (admin) => {
    for (const { datname } of await admin<{ datname: string }[]>`select datname from pg_database`)
      names.push(datname);
  });
  return names;
}

/** Refuses any database a suite does not own. */
export function dropSuiteDatabase(url: URL): Promise<void> {
  if (!OWNED.test(url.pathname))
    throw new Error(`refusing to drop a database no suite owns: ${url.pathname}`);
  return onServerOf(url, async (admin, name) => {
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
  });
}

async function onServerOf(
  url: URL,
  work: (admin: postgres.Sql, name: string) => Promise<unknown>,
): Promise<void> {
  const name = url.pathname.slice(1);
  if (!/^[A-Za-z0-9_]+$/.test(name) || name.length > 63)
    throw new Error(`refusing an unusual database name: ${name}`);
  const maintenance = new URL(url);
  maintenance.pathname = "/postgres";
  const admin = postgres(maintenance.toString(), { max: 1, onnotice: () => {} });
  try {
    await work(admin, name);
  } finally {
    await admin.end();
  }
}

/** Postgres requires that the template takes no connection while it is copied. */
export function cloneDatabase(template: URL, to: URL): Promise<void> {
  if (!OWNED.test(to.pathname) || !OWNED.test(template.pathname))
    throw new Error(`refusing to clone into a database no suite owns: ${to.pathname}`);
  const from = template.pathname.slice(1);
  if (!/^[A-Za-z0-9_]+$/.test(from)) throw new Error(`refusing an unusual database name: ${from}`);
  return onServerOf(to, async (admin, name) => {
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
    await admin.unsafe(`create database "${name}" template "${from}"`);
  });
}

/** Refuses any database a suite does not own, so the dev database is never dropped. */
export function recreateDatabase(url: URL): Promise<void> {
  if (!OWNED.test(url.pathname))
    throw new Error(`refusing to drop a database no suite owns: ${url.pathname}`);
  return onServerOf(url, async (admin, name) => {
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
    await admin.unsafe(`create database "${name}"`);
  });
}
