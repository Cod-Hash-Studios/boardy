import { MINUTE, secondsOf } from "@app/utils/time";
import { log } from "../common/logger";
import {
  classifyHistory,
  type ExecutesSql,
  type JournalEntry,
  recordedMigrations,
} from "../db/migration-journal";
import { jobsSchemaVersion } from "../integrations/pg-boss";

/*
 * The worker's start-up gate: no job runs until the database holds this
 * build's migrations and pg-boss schema. Only the API migrates, so a worker
 * started first would fail on every new column.
 *
 * - **Older**: it polls while the API migrates, and past `boundMs` throws so
 *   the host restarts it.
 * - **Newer**: a later release migrated it. It warns and opens.
 * - **Foreign**: it throws at once, unless `ALLOW_FOREIGN_DATABASE=1`.
 * - A pg-boss schema **ahead** of this build throws at once, since pg-boss
 *   refuses to start on it.
 *
 * The worker never migrates, so a failed migration fails the API's deploy.
 */

export const SCHEMA_POLL_MS = 5_000;
/** Long past an API's start, within any host's health-check window. */
export const SCHEMA_WAIT_BOUND_MS = 10 * MINUTE;

export class SchemaGateError extends Error {
  override name = "SchemaGateError";
}

export interface SchemaGateInput {
  db: ExecutesSql;
  entries: JournalEntry[];
  /** The pg-boss schema version this build runs on. */
  jobsSchema: number;
  allowForeignHistory: boolean;
  /** Called at each poll with what the gate waits for. */
  onWaiting?: (awaited: string) => void | Promise<void>;
  pollMs?: number;
  boundMs?: number;
}

export async function waitForSchema({
  db,
  entries,
  jobsSchema,
  allowForeignHistory,
  onWaiting,
  pollMs = SCHEMA_POLL_MS,
  boundMs = SCHEMA_WAIT_BOUND_MS,
}: SchemaGateInput): Promise<void> {
  const deadline = Date.now() + boundMs;
  let announced = false;
  let warnedNewer = false;
  for (;;) {
    const { state, missing, unknown } = classifyHistory(entries, await recordedMigrations(db));
    const jobsAt = await jobsSchemaVersion(db);

    if (state === "foreign" && !allowForeignHistory) {
      throw new SchemaGateError(
        `The database records ${unknown.length} migration(s) its journal does not know, not all after its own: another project's database, or one that ran a migration this build's history never had. Check DATABASE_URL; ALLOW_FOREIGN_DATABASE=1 adopts it.`,
      );
    }
    if (state === "newer" && !warnedNewer) {
      warnedNewer = true;
      log.warn("the database is ahead of this build: a later release migrated it", {
        laterMigrations: unknown.length,
      });
    }
    if (jobsAt !== null && jobsAt > jobsSchema) {
      throw new SchemaGateError(
        `The queue's schema is at version ${jobsAt}, newer than the ${jobsSchema} this build's pg-boss runs on, which refuses it: a newer release migrated it. Deploy that release's worker.`,
      );
    }

    const awaited = [
      ...(missing.length > 0 ? [`migration ${missing[missing.length - 1]?.tag}`] : []),
      ...(jobsAt !== jobsSchema ? [`queue schema ${jobsSchema}`] : []),
    ].join(" and ");
    if (awaited === "") {
      if (announced) log.info("the database reached this build's schema");
      return;
    }
    if (Date.now() >= deadline) {
      throw new SchemaGateError(
        `The database still lacks ${awaited} after ${secondsOf(boundMs)} s (migrations missing: ${missing.map((entry) => entry.tag).join(", ") || "none"}; queue schema at ${jobsAt ?? "none"}). The API applies them before it serves, and \`bun run db:migrate\` locally; check its deploy.`,
      );
    }
    if (!announced) {
      announced = true;
      log.info("waiting for the database's schema", {
        awaited,
        missingMigrations: missing.length,
        queueSchema: jobsAt,
      });
    }
    await onWaiting?.(awaited);
    await Bun.sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
  }
}
