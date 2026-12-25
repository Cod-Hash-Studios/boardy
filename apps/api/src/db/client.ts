import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { log } from "../common/logger";
import { env } from "../config/env";
import { applicationPoolOptions } from "./pool";
import { schemaPowerProblem, schemaPowersOf } from "./privileges";
import { createProbe } from "./probe";
import { applicationPoolFor } from "./process-pool";
import { resolveSsl } from "./ssl";

const ssl = resolveSsl(env);

if (env.isProduction && ssl && !ssl.rejectUnauthorized) {
  log.warn(
    "DATABASE_SSL=require encrypts the connection but does not verify the server certificate. Prefer verify-full (with DATABASE_CA_CERT if needed).",
  );
}

const client = postgres(
  env.DATABASE_URL,
  applicationPoolOptions({ ...applicationPoolFor(Bun.main, env), ssl }),
);

/**
 * In production, refuses to serve people or run jobs as a role that could change the schema:
 * `db/privileges.ts` would then guard nothing. A loopback end-to-end stack runs on one role.
 */
export async function refuseSchemaPowers(): Promise<void> {
  if (!env.isProduction || env.E2E_LOOPBACK_ONLY) return;
  const problem = schemaPowerProblem(await schemaPowersOf(client));
  if (problem) throw new Error(`Refusing to start: ${problem}`);
}

// No schema, so no relational API (`db.query`), which would bypass `scoped()`.
// Better Auth's adapter gets its tables separately.
export const db = drizzle(client);
export type Database = typeof db;

/**
 * The probe's own connection, opened on first use. On the request pool it
 * would queue behind traffic, so a busy but healthy database would read as unready.
 */
let probeClient: ReturnType<typeof postgres> | undefined;

function probeConnection() {
  probeClient ??= postgres(env.DATABASE_URL, {
    max: 1,
    idle_timeout: 60,
    // Shorter than the pool's 10 s, which would miss any orchestrator's timeout.
    connect_timeout: 5,
    max_lifetime: 1800,
    prepare: false,
    ssl,
    connection: {
      application_name: `${env.appName}-health`,
      statement_timeout: 5_000,
    },
  });
  return probeClient;
}

/**
 * How long one probe result is reused. The auth middleware probes on every
 * request with a session cookie, which anyone can send. Uncached, that would
 * starve the readiness check.
 */
const PROBE_TTL_MS = 1_000;

// A postgres.js query is lazy: `.execute()` sends it.
const probe = createProbe(() => probeConnection()`select 1`.execute(), PROBE_TTL_MS);

/** Whether the database answers, cached for `PROBE_TTL_MS`. */
export function pingDb(): Promise<boolean> {
  return probe.ping();
}

/**
 * The realtime hub's listening connection, outside the pool. `onListen` runs
 * again after each reconnection. Never use a transaction-mode pooler, where
 * `LISTEN` holds nothing.
 */
export interface Listener {
  listen(
    channel: string,
    onNotify: (payload: string) => void,
    onListen: () => void,
  ): Promise<{ unlisten: () => Promise<void> }>;
  end(): Promise<void>;
}

export function openListener(): Listener {
  const client = postgres(env.DATABASE_URL, {
    max: 1,
    prepare: false,
    ssl,
    connection: { application_name: `${env.appName}-listen` },
  });
  return {
    listen: async (channel, onNotify, onListen) => {
      const { unlisten } = await client.listen(channel, onNotify, onListen);
      return { unlisten: async () => void (await unlisten()) };
    },
    end: () => client.end({ timeout: 1 }),
  };
}

/** Closes the pool and the probe connection. */
export async function closeDb(): Promise<void> {
  probe.reset();
  await Promise.all([client.end(), probeClient?.end()]);
}
