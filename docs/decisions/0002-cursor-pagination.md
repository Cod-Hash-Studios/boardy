# 0002. Lists paged by opaque cursor

- Status: accepted
- Date: 2026-10-24

## Context

A list is read a page at a time while rows are being written. With an offset,
a row written between two requests shifts every later row: one shows on two
pages, another on none. Rows written in one transaction share `now()`, so a
timestamp alone does not order them.

## Decision

Keyset pagination on `(createdAt, position)`, `position` being an identity
column, behind an opaque cursor bound to the filters it was written for. It is
correct under concurrent writes and costs the same on the last page as on the
first; an opaque cursor leaves the order free to change.

## Options considered

- Offset and limit, with a total.
- Keyset pagination on a strict order, behind an opaque cursor, without a total.

## Consequences

- No total and no jump to page N; "show more" is the interaction.
- A paged table carries a `position` identity column and an index ending on
  it.
- A cursor sent with other filters is refused (400 `INVALID_CURSOR`).
- A cursor names the list that wrote it and holds keys Postgres takes for
  their types; another list's, or one out of range, is refused the same way.
- A row is placed by the `now()` and the `position` of the transaction that
  wrote it, and becomes visible when that transaction commits. A
  transaction that started before a page was read and commits after it
  places its row behind the cursor: a client paging forward never sees it,
  though it reads every row committed before its first page and every row
  written after its last. A list that must show such rows reads from the
  first page again.
