import { existsSync, writeFileSync } from "node:fs";
import { log } from "../common/logger";
import { reportError } from "../common/observability";
import { closeDb } from "../db/client";
import { exportPerson } from "../modules/auth";

/**
 * Writes one person's data as JSON, for their access or portability request, once the operator
 * verified who asks. It refuses a file that exists.
 *
 *   bun run db:export-person <email> <file>            # dev, from apps/api
 *   bun dist/jobs/export-person.js <email> <file>      # production bundle
 */
const [email, file] = Bun.argv.slice(2);
try {
  if (!email || !file) throw new Error("usage: export-person <email> <file>");
  if (existsSync(file)) throw new Error(`${file} exists: name a new file`);
  const exported = await exportPerson(email);
  writeFileSync(file, `${JSON.stringify(exported, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  const rows = Object.fromEntries(
    Object.entries(exported.tables).map(([table, written]) => [table, written.length]),
  );
  log.info("the person's data was exported", { userId: exported.person, file, rows });
} catch (error) {
  reportError("the person's export failed", error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
