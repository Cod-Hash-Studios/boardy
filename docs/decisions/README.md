# Decisions

One record per significant choice that is costly to reverse — a technology,
a data model, a module boundary, a security property — in one
shape: Status, Context, Decision, Options considered,
Consequences, on about a page. A record names mechanisms; it names a path
only where the path is the mechanism's name, since files move.

## When to write one

A record is for a choice a later reader would otherwise reopen: one with
real alternatives, whose reversal would touch many files, a migration or a
deployment. A convention — how a check, a test, a commit or a merge is
written — goes in `CONTRIBUTING.md`, and a local
choice of code in its comment or its commit.

## Numbering

Records 0001 to 0026 are those of the foundation the app is built on, the
later ones the board's own. Numbers are never reused or renumbered: a gap is
a record withdrawn, and a link to a record stays valid.

## When a record changes

A record is never edited except its Status line. A change of mind is a new
record that supersedes the old one: the new one's Status reads
`accepted, supersedes NNNN`, the old one's `superseded by NNNN`.

## The Status line

One of `proposed`, `accepted`, `accepted, supersedes NNNN` or
`superseded by NNNN`. The index below carries each record's title as its
H1 reads.

| # | Decision |
|---|---|
| [0001](0001-problem-details-for-errors.md) | Errors as RFC 9457 Problem Details |
| [0002](0002-cursor-pagination.md) | Lists paged by opaque cursor |
| [0004](0004-postgres-job-queue.md) | Scheduled work from a Postgres queue, in a worker |
| [0006](0006-two-phase-organization-deletion.md) | An organization is deleted in two phases |
| [0007](0007-modular-monolith-api.md) | The API is a modular monolith |
| [0008](0008-better-auth.md) | Better Auth for authentication |
| [0009](0009-drizzle-generated-migrations.md) | Drizzle, with generated SQL migrations |
| [0011](0011-write-contracts.md) | Writes declare idempotency keys and revisions |
| [0013](0013-one-tenancy-organizations.md) | One tenancy: organizations, sharing tables scoped in the application |
| [0014](0014-no-cross-origin-browser.md) | The browser reaches the API only through the web app, with no CORS |
| [0019](0019-import-boundaries-are-one-registry-judged-resolved.md) | An import boundary is an entry of one registry, judged on the resolved import graph |
| [0021](0021-sign-in-by-a-posted-id-token.md) | Google, Apple and GitHub sign-in through providers of our own, by a bounded code exchange or a posted ID token |
| [0024](0024-one-transaction-per-migration.md) | Each migration is one transaction, applied by an applier of our own |
| [0025](0025-registries-assembled-from-each-modules-files.md) | Each app and package assembles its registries from its modules' files |
| [0026](0026-client-address-by-ordered-hops.md) | The client address is read hop by hop, each hop checked in its place and crossed once |
| [0027](0027-a-guest-is-a-member-with-the-guest-role.md) | A guest is a member with the `guest` role, and a share opens what it names |
| [0030](0030-a-screen-loads-from-any-site-and-the-sandbox-is-what-holds-it.md) | A screen loads from any site over https, and the sandbox is what holds it |
| [0031](0031-a-screen-s-page-is-kept-on-the-machine-and-written-into-a-shell.md) | A screen's page is kept on the machine, and written into a shell of the screens' origin |
| [0032](0032-a-screen-is-held-by-its-mode-and-speaks-over-one-checked-port.md) | A screen is held by its mode, and speaks to the board over one port it is never believed on |
| [0033](0033-an-element-of-a-screen-is-named-by-an-id-written-in-its-file.md) | An element of a screen is named by an id written in its file, once something refers to it |
| [0034](0034-the-drawing-lies-over-the-live-pages-open-where-they-show.md) | The drawing lies over the live pages, open where they show |
| [0035](0035-a-proposal-is-a-difference-and-a-component-is-a-file.md) | A proposal is kept as a difference, and a component is a file with declared settings |
| [0036](0036-a-drawn-object-grows-by-optional-fields.md) | A drawn object grows by optional fields, its plain text always there |
| [0037](0037-the-board-is-drawn-on-the-gpu-by-an-engine-of-its-own.md) | The board is drawn on the GPU, by an engine of its own |
| [0038](0038-each-drawing-has-a-browser-of-its-own.md) | Each drawing has a browser of its own, and the long ones a lane of their own |
| [0039](0039-a-tab-shows-the-organization-its-address-names.md) | A tab shows the organization its address names, and the API acts in the one a request names |
| [0040](0040-the-board-has-one-engine-and-no-board-is-converted.md) | The board has one engine, and no board is converted |
| [0041](0041-a-page-asks-the-app-for-the-agents-of-the-machine.md) | A page asks the desktop app for the agents of the machine, by one narrow bridge |
| [0042](0042-a-person-s-own-tools-are-turned-on-one-at-a-time.md) | A person's own tools are turned on one at a time, and a page knows their names alone |
| [0043](0043-a-person-s-own-claude-code-runs-on-a-machine-of-ours.md) | A person's own Claude Code runs on a machine of ours, in a folder and behind walls of their own |
