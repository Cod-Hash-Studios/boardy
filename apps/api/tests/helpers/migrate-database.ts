/**
 * Migrates the database every parallel worker is cloned from
 * (`scripts/test-postgres.ts`). Run from `apps/api` with `TEST_DATABASE_URL` set.
 */
import { closeDb, migrateTestDb } from "./db";

await migrateTestDb();
await closeDb();
process.exit(0);
