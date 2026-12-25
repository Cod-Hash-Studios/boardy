import { ON_DEMAND_JOBS, WAKE_JOBS } from "@app/types";
import { log } from "../common/logger";
import { reportError } from "../common/observability";
import { env } from "../config/env";
import { migrateJobs } from "../integrations/pg-boss";
import { MIGRATIONS_FOLDER } from "./migration-journal";
import { openMigrationSession, withMigrationLock } from "./migration-session";
import { migrateDatabase, retryOnContention } from "./migrator";
import { grantApplication, roleOf } from "./privileges";
import { resolveSsl } from "./ssl";

/**
 * The migrator's process: the SQL migrations, then pg-boss's schema, which
 * the worker only waits for. Production dependencies only, so the container
 * runs it before the server:
 *
 *   bun run db:migrate          # dev, from apps/api
 *   bun dist/db/migrate.js      # production bundle
 *
 * Re-running is a no-op. An advisory lock, held on a session of its own
 * (`db/migration-session.ts`), serialises replicas starting together.
 */
const session = openMigrationSession({
  url: env.migrationUrl,
  ssl: resolveSsl(env),
  applicationName: `${env.appName}-migrate`,
});

try {
  await withMigrationLock(session, async () => {
    const outcome = await retryOnContention(() =>
      migrateDatabase({
        db: session.db,
        folder: MIGRATIONS_FOLDER,
        allowForeignHistory: process.env.ALLOW_FOREIGN_DATABASE === "1",
        // Inside the lock, so no replica sees one schema migrated without the other.
        migrateJobs: () =>
          migrateJobs(
            {
              connectionString: env.migrationUrl,
              ssl: resolveSsl(env),
              applicationName: `${env.appName}-migrate`,
              max: 1,
            },
            ON_DEMAND_JOBS,
            WAKE_JOBS,
          ),
      }),
    );
    // A separate application role gets its grants, new tables included.
    const application = roleOf(env.DATABASE_URL);
    if (application !== roleOf(env.migrationUrl)) await grantApplication(session.sql, application);
    if (outcome === "migrated") log.info("database migrations applied");
  });
} catch (error) {
  reportError("database migration failed", error, { fatal: true });
  process.exitCode = 1;
} finally {
  await session.end();
}
