# 0024. Each migration is one transaction, applied by an applier of our own

- Status: accepted
- Date: 2026-11-27

## Context

drizzle-kit generates the migrations ([0009](0009-drizzle-generated-migrations.md)).
Drizzle's migrator applies every pending file in one transaction, and only
files later than the newest recorded. A product that grows pays for both: a
concurrent index build cannot be a migration, so an index on a table that
holds rows is a manual step before the deploy; the locks of the first file
are held until the last file commits; a constraint added `NOT VALID` and
validated in the next file locks as one; and a file merged after a later one
is skipped in silence.

Drizzle offers no per-file or non-transactional mode, in 0.45 or in 1.0's
release candidates.

## Decision

An applier of our own, with its journal reader. It reads the files the way
Drizzle reads them, applies each pending one in journal order in a
transaction of its own with its row of Drizzle's history table, matched by
its time rather than the newest, and runs a file opening with dbmate's
`-- migrate:up transaction:false` outside any. It holds an advisory lock
on one connection that is never recycled, and a replica waiting for it
polls rather than waits in `pg_advisory_lock()`, whose snapshot a peer's
concurrent build would wait for. Each migration's transaction sets a lock
timeout, and the applier retries on contention. A file outside a
transaction runs under the session's statement timeout instead, since a
concurrent build waits for older transactions, and the applier drops only
the failed builds in `public`, never pg-boss's own. The single-statement lock rules are squawk's,
with its own exemption comment.

## Options considered

- **Keep Drizzle's migrator**, with a patch around it for each of these.
- **dbmate, node-pg-migrate or graphile-migrate** over drizzle-kit's SQL:
  one transaction per file and an opt-out, the standard shape (Rails'
  `disable_ddl_transaction!` too), but each keeps a history table of its
  own, which every existing database would have to be converted to, and
  none reads drizzle-kit's journal.
- **An applier of our own** over drizzle-kit's files and Drizzle's
  history table, with the standard shape.

## Consequences

- A concurrent index build is a migration; a build that would outlast the
  deploy's health-check window is still run by hand before it.
- A constraint is validated in the next migration, not the next release.
- Existing databases need no conversion: the history table is the same.
- The applier is on the deploy path and its tests are ours to keep.
- Migrations still run at boot. A pre-deploy release step on the platform
  would let the worker's schema gate and the boot wrapper go.
