# 0008. Better Auth for authentication

- Status: accepted
- Date: 2026-10-25

## Context

Every product forked from this repository needs passwordless sign-in,
organizations with roles and invitations, and platform admins who can
manage accounts and act as a user. Accounts, sessions and memberships must
live in the product's own PostgreSQL database, next to the rows they scope,
so a membership check and the data it guards share one transaction and one
backup.

## Decision

Better Auth, configured in the API's auth module, its tables in the
product's schema through its Drizzle adapter. It provides
here sign-in by a six-digit email code (the `emailOTP` plugin), Google and
Apple (through providers of our own, [0021](0021-sign-in-by-a-posted-id-token.md)),
organizations with the roles `owner`, `admin` and `member` and their
invitations (the `organization` plugin), and platform admins who list
accounts, set their role, ban, remove and impersonate them (the `admin`
plugin). It is the one
option that keeps every account in our database without writing the
organization and admin features.

## Options considered

- **Auth.js**: mature for OAuth sign-in, but organizations, roles,
  invitations and impersonation would be written here.
- **Lucia**: deprecated by its author as a library, now a guide to writing
  sessions oneself; everything above sessions would be written here.
- **A hosted provider (Clerk, Auth0)**: organizations and an admin console
  included, but the accounts live with the vendor, priced per active user,
  and every membership check crosses the network or reads a copy.
- **Better Auth**: a library running inside the API on its database, with
  plugins for email codes, organizations and administration.

## Consequences

- Its version is pinned exactly in every app, and the facts suite refuses
  two apps resolving different versions: its behaviour is read from its
  source, which an upgrade may change.
- Its defaults are hardened by hooks the auth module maintains: every
  endpoint it routes is closed or opened in one list, which a test holds to
  the routes it mounts; the `before` and `after` hooks bound free-text fields, throttle,
  limit a session's lifetime and an impersonation's, refuse another
  organization's rows, delete an organization in two phases
  ([0006](0006-two-phase-organization-deletion.md)) and audit its writes.
- Its writes commit before our hooks run, so their audit entries are
  best-effort (`recordAuditSafely()`), unlike a module's.
- Its routes answer its own error body, not Problem Details
  ([0001](0001-problem-details-for-errors.md)), which the web maps
  separately.
- An upgrade is checked by the API tests that run through the real
  instance.
