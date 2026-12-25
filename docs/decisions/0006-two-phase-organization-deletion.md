# 0006. An organization is deleted in two phases

- Status: accepted
- Date: 2026-10-25

## Context

Every row an organization owns references it with `ON DELETE CASCADE`.
Deleting it in one statement locks all those rows at once and, for a large
organization, runs past the statement timeout and rolls back: the
organization can then never be deleted.

## Decision

Two phases. The request marks the organization deleted, removes its members
and invitations, and clears the sessions acting in it, so from its commit no
read finds it. The worker's purge job then deletes its rows table by table in
batches, its audit log included, then the organization.

## Options considered

- One cascading `DELETE` in the request.
- Mark it deleted in the request, then purge its rows in batches in the
  background.

## Consequences

- The deletion answers at once whatever the organization's size.
- Its rows remain in the database until the purge runs, invisible to every
  read.
- A product table that cascades from `organization` is purged without being
  named.
