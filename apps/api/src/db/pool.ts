import { MINUTE, SECOND } from "@app/utils/time";
import type postgres from "postgres";

/** The application pool's options, free of side effects so tests reuse them without connecting. */
export function applicationPoolOptions(input: {
  applicationName: string;
  max: number;
  ssl: postgres.Options<Record<string, never>>["ssl"];
}): postgres.Options<Record<string, never>> {
  return {
    max: input.max,
    idle_timeout: 60,
    connect_timeout: 10,
    max_lifetime: 1800,
    // Required behind transaction poolers (PgBouncer, Supabase pooler).
    prepare: false,
    ssl: input.ssl,
    connection: {
      application_name: input.applicationName,
      // A runaway query must not hold a pool slot forever.
      statement_timeout: 30_000,
      /**
       * Below `statement_timeout`, so a lock wait answers 503 with
       * `Retry-After` rather than 500. Above the migrator's, so a request
       * queued behind a waiting DDL outlives it.
       */
      lock_timeout: 10 * SECOND,
      /**
       * Bounds the gaps between statements. A transaction waiting on an email
       * or a provider call keeps its connection and locks, and would saturate
       * the pool. Longer than `statement_timeout`, so within-budget statements are not killed.
       */
      idle_in_transaction_session_timeout: MINUTE,
    },
  };
}
