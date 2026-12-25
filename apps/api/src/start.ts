import { runChildren } from "./common/children";

/**
 * The API image's command: migrate, then serve, each as a child of this PID 1.
 *
 * `DATABASE_MIGRATION_URL` goes to the migrator alone, so nothing reading
 * the server's `process.env` finds the owner role. It is no boundary against
 * reading files: `/proc/1/environ` still holds it.
 *
 *   bun dist/start.js             # the image's CMD, on every replica
 */
const extension = import.meta.path.endsWith(".ts") ? "ts" : "js";
const entry = (file: string) => `${import.meta.dir}/${file}.${extension}`;

const migrated = await runChildren([{ path: entry("db/migrate"), env: process.env }]);
if (migrated !== 0) process.exit(migrated);

const { DATABASE_MIGRATION_URL: _migratorOnly, ...serving } = process.env;
process.exit(await runChildren([{ path: entry("index"), env: serving }]));
