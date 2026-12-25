import { defineConfig } from "drizzle-kit";
import { type DatabaseSslMode, resolveSsl } from "./src/db/ssl";

/**
 * `generate` and `check` read only the schema and the migration folder, so
 * they run without a database. Every other drizzle-kit command needs one, and
 * fails here with a clear message when DATABASE_URL is missing.
 */
const databaseUrl = process.env.DATABASE_URL;
const needsDatabase = !["generate", "check"].includes(process.argv[2] ?? "");
if (needsDatabase && !databaseUrl) {
  throw new Error("DATABASE_URL is required to run this drizzle-kit command");
}

const ssl = databaseUrl
  ? resolveSsl({
      ...process.env,
      DATABASE_URL: databaseUrl,
      DATABASE_SSL: process.env.DATABASE_SSL as DatabaseSslMode | undefined,
    })
  : false;

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  ...(databaseUrl
    ? {
        dbCredentials: {
          url: databaseUrl,
          // Same resolution as the runtime client (`src/db/ssl.ts`).
          ssl,
        },
      }
    : {}),
});
