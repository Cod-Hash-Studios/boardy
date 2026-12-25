# 0009. Drizzle, with generated SQL migrations

- Status: accepted
- Date: 2026-10-25

## Context

The API needs typed queries over PostgreSQL that stay close to SQL — row
locks, upserts, keyset pagination, transactions passed between functions —
and a schema that evolves under a running deployment: the API applies
pending migrations at boot while the previous release still serves. Better
Auth needs an adapter for the same database and the same schema.

## Decision

Drizzle. Each module declares its tables in its own schema file, Better
Auth's live together beside them, and `bun run db:generate` writes the
migration — plain SQL and a snapshot — which is committed with the schema
change and read in review. Generated SQL can be edited before it is
committed, as a column drop in two releases requires. How the migrations are
applied — each file in a transaction of its own, by an applier of ours over
drizzle-kit's journal — is [0024](0024-one-transaction-per-migration.md).

## Options considered

- **Prisma**: a generated client and generated migrations, but from a
  schema language of its own rather than TypeScript each module can own in
  its folder, and with queries further from SQL.
- **Kysely**: a typed SQL builder close to Drizzle's queries, but with no
  schema of its own to generate migrations from: they are written by hand
  and the types kept in step with them.
- **Hand-written SQL migrations** with any query layer: full control, but
  nothing derives a migration from the schema or notices one missing.
- **Drizzle** with drizzle-kit: the schema in TypeScript, typed queries
  that read as SQL, and SQL migrations generated from the schema's diff.

## Consequences

- `bun run check:migrations` regenerates and fails when a file would
  change, so a schema change without its migration does not pass `check`;
  the facts suite refuses a table or index no journaled migration creates,
  and a journal out of order, which the applier would misread (0024).
- The migration safety suite refuses a statement that rewrites or
  scans an existing table under a lock that blocks writes, since a pending
  migration runs at boot, under a running deployment.
- The API suite builds its database from the committed migrations on
  Postgres, so a migration that fails to apply turns it red.
- Drizzle is pre-1.0: its measured behaviour is written down in the
  database rule of the developer guide, and checked again on an upgrade.
