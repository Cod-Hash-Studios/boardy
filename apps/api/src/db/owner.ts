import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../config/env";
import { resolveSsl } from "./ssl";

/**
 * A one-connection database as the schema's owner, for a process that alone holds its URL beside
 * the migrator: the queue's supervisor (`jobs/supervise.ts`), which reads the schema gate with it.
 */
export function ownerDatabase(applicationName: string) {
  const client = postgres(env.migrationUrl, {
    max: 1,
    prepare: false,
    ssl: resolveSsl(env),
    connection: { application_name: applicationName },
  });
  return { db: drizzle(client), end: () => client.end({ timeout: 1 }) };
}
