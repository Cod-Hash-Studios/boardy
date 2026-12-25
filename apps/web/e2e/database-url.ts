/**
 * The suite's own database per worktree, never the dev one. The suite writes
 * and deletes rows, so its verdict must not depend on another session's data.
 */
export function e2eDatabaseUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const e2e = env.E2E_DATABASE_URL;
  if (!e2e) {
    throw new Error("E2E_DATABASE_URL is not set; run the suite through `bun run test:e2e`");
  }
  const name = new URL(e2e).pathname.slice(1);
  if (!/_e2e_[0-9a-f]{8}$/.test(name)) {
    throw new Error(`E2E_DATABASE_URL must name an end-to-end database, …_e2e_<worktree>: ${name}`);
  }
  if (env.DATABASE_URL && sameDatabase(env.DATABASE_URL, e2e)) {
    throw new Error("E2E_DATABASE_URL names the dev database; the suite never runs on it");
  }
  return e2e;
}

function sameDatabase(a: string, b: string): boolean {
  const [x, y] = [new URL(a), new URL(b)];
  return x.host === y.host && x.pathname === y.pathname;
}
