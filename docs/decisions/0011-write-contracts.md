# 0011. Writes declare idempotency keys and revisions

- Status: accepted
- Date: 2026-10-25

## Context

A client that loses an answer — a timeout, a dropped connection, a mobile
app going offline — cannot tell whether its write happened. Retrying a
creation may create it twice; retrying a change may overwrite what someone
else changed in between. Two people editing the same row silently lose one
another's work.

## Decision

Write contracts, declared once per route and honoured by one middleware,
which also documents them in the OpenAPI document. A creation, a send or a
charge takes an `Idempotency-Key`: the key is reserved before the work under
a transaction-scoped lock, bound to a digest of the request, and answered
with the work in the same transaction, so a repeat replays the recorded
answer and the same key with another request is refused. A resource a client
changes carries a revision, raised by the statement that writes; a change or
a delete names it in `If-Match`, checked once the row is locked, and is
refused 412 when the row moved past it, 428 when it names none.

## Options considered

- **Nothing**: the client never retries a write and the last write wins.
- **Optimistic UI only**: the screen shows the change at once and refetches,
  which hides the problem from one person but neither stops a duplicate nor
  detects a lost update.
- **Write contracts at the HTTP layer**: the `Idempotency-Key` header of the
  IETF draft for non-idempotent requests, and RFC 9110 revisions (`ETag`,
  `If-Match`) for changes, each declared per route.

## Consequences

- A client retries a creation safely after a lost answer, and a change
  never overwrites one it has not seen.
- A route with a key holds its transaction open from its first write to its
  answer, so an effect outside the database runs after the commit.
- Keys are stored and expire; the cleanup job deletes them.
- A retried change after a lost answer is refused 412, and the client reads
  the resource again.
