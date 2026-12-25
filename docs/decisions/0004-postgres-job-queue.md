# 0004. Scheduled work from a Postgres queue, in a worker

- Status: accepted
- Date: 2026-10-24

## Context

The product has scheduled work (the daily cleanup, purging deleted
organizations) and will have deferred work (sending something later). A timer
inside the API process loses its jobs on restart, retries nothing, and runs
once per replica.

## Decision

pg-boss, in a worker started from the API's image. It keeps jobs in the
database the product already runs, so a job enqueued in a request's
transaction commits or rolls back with it; it states Bun support (Graphile
Worker does not); and it adds no service to operate.

## Options considered

- `Bun.cron` or a timer in the API process.
- An external cron calling a script.
- A queue in the existing Postgres: pg-boss, or Graphile Worker.
- A dedicated broker (Redis, SQS).

## Consequences

- The worker waits for the database to hold its build's migrations and queue
  schema before running a job; only the API migrates.
- Every job is idempotent and declares bounded retries; one that spends them
  is reported once.
- The queue's connections count against the database's limit, the one the
  worker listens on among them: an on-demand job written wakes it at once,
  and the polling, every two seconds, finds a retry, a deferred one, and one
  whose notice was lost.
