# Architecture

<!-- How the system is organised today, in the C4 model's levels; why a
structural choice was made is a decision record (decisions/), linked from
here. -->

## Context

```mermaid
flowchart TB
  person([Person<br/>a member of an organization, or an account in none,<br/>in a browser or the native app])
  admin([Platform admin<br/>manages every account])
  edge[Edge proxy<br/>TLS, the client address]
  system[[The product]]
  store[Object store<br/>S3-compatible, presigned URLs]
  google[Google<br/>OAuth sign-in]
  apple[Apple<br/>ID token sign-in]
  resend[Resend<br/>transactional email]
  fcm[Firebase Cloud Messaging<br/>push]
  ai[AI vendors<br/>the ai module's endpoints, AssemblyAI]
  observe[Sentry and PostHog<br/>faults, product events]
  monitor[A monitor of yours<br/>health, metrics, usage]

  person -->|HTTPS| edge
  admin -->|HTTPS| edge
  person -->|presigned PUT, GET| store
  edge --> system
  system --> store
  system -->|code exchange, ID token keys| google
  system -->|ID token keys| apple
  system -->|sign-in codes, invitations, links| resend
  resend -.->|email| person
  system -->|pushes| fcm
  fcm -.->|push| person
  system -->|tasks| ai
  system -->|faults, events| observe
  monitor -->|polls| edge
```

<!-- Add the product's own actors and external systems: a payment provider,
a partner's API. -->

## Containers

```mermaid
flowchart LR
  edge[Edge proxy] --> web[Web app<br/>Next.js]
  web -->|/api/*, private network| api[API<br/>Hono on Bun]
  api --> db[(PostgreSQL)]
  worker[Worker<br/>pg-boss] --> db
  api --> store[(Object store)]
  browser([Browser, phone]) -->|presigned PUT, GET| store
  api --> resend[Resend]
  api --> google[Google, Apple]
  api --> fcm[FCM]
  api --> ai[AI vendors]
  worker --> store
  worker --> resend
  worker --> fcm
  worker --> ai
  api -->|private network| runner[Runner<br/>optional]
  runner -->|the person's own plan| anthropic[Anthropic]
  runner -->|the connector| edge
```

| Container | Role | Runs as |
|---|---|---|
| Web app | Pages, and the proxy through which the browser reaches the API ([0014](decisions/0014-no-cross-origin-browser.md)) | `apps/web`, the Next.js standalone server on Node.js |
| Desktop app | A shell around the web app's pages, holding none of their code ([`desktop.md`](desktop.md)) | `apps/desktop`, Electron, on a person's computer |
| API | Every business rule, as modules; migrates the database at boot | `apps/api`, a Bun bundle |
| Runner | A person's own Claude Code, plugged in from the browser: a folder a person, a program a turn, no database ([0043](decisions/0043-a-person-s-own-claude-code-runs-on-a-machine-of-ours.md)). Optional | `apps/runner`, a Bun bundle beside the published program |
| Worker | Every scheduled job, from a queue in the database ([0004](decisions/0004-postgres-job-queue.md)) | the API's image, another command |
| Database | Every row, and the job queue | PostgreSQL |

## Modules

The single list of the API's modules, in dependency order: a module depends
only on modules above it. Its rows are the folders of
`apps/api/src/modules/`, and each "Depends on" is what the module's files
other than `routes.ts` import, except a registry root's import of a
module's share (`ai/policy.ts`, `storage/rules.ts`). A change that adds a module or an import between modules
updates its row in the same commit. A product module's kind is `product`.

| Module | Kind | Responsibility | Depends on |
|---|---|---|---|
| `realtime` | template | Each audited write announced after its commit, and the live stream per organization that carries it, filtered by the caller's role, then by the product's audience hook | — |
| `audit` | template | The organization's audit log | `realtime` |
| `rate-limit` | template | Throttles stored in Postgres | — |
| `notifications` | template | Transactional emails, in every locale; the notification system: `notify()`, its types' registry, the inbox, a person's choices and quiet hours, the delivery log, and its email channel: the one-click unsubscribe, Resend's events and the sending budget shared with `auth`; push through FCM to a person's devices | `rate-limit` |
| `storage` | template | Objects in an S3-compatible store, each under its organization's prefix, bounded by its purpose | — |
| `organizations` | template | Membership counts, organization deletion, invitations' lifecycle, the name under a revision | `audit` |
| `users` | template | A person's profile, the name under a revision | `organizations` |
| `stats` | template | The product's own statistics: views and funnel events counted first-party, rolled up daily and kept 25 months, a person's days of use, and a window's numbers, with the product's meaning of activated, its onboarding's steps and its money given through three hooks | `rate-limit` |
| `auth` | template | Sign-in, sessions, organizations and roles, through Better Auth | `audit`, `notifications`, `organizations`, `rate-limit`, `stats` |
| `broadcasts` | template | A platform admin's announcements: composed per locale, targeted (everyone, an organization, a person, a product's segment), previewed, sent to oneself, scheduled and fanned out a batch at a time, cancelled, and their deliveries counted | `auth`, `notifications` |
| `ai` | template | AI capabilities behind one door: the task policy, the gate, the budget, the ledger, the proposals, and long runs a vendor ends by callback or check | `audit`, `auth`, `rate-limit` |
| `idempotency` | template | Write contracts: idempotency keys and revisions | `auth` |
| `routing` | template | Mounts each operation from its entry in `API_ROUTES` — guards, act, write contract, answer — and spends a stream's AI request | `ai`, `auth`, `idempotency` |
| `access` | product | Who may do what on a project or a board: a member's role read as an access, the shares that make a guest, their email and their withdrawal, and the wider of the two when both apply | `audit`, `auth`, `notifications`, `organizations` |
| `archives` | product | What was deleted in an organization, by whom and from where; restoring it, deleting it for good, and its purge after 30 days. Each module that owns a kind fills the hook that restores and purges it | `audit`, `auth` |
| `projects` | product | An organization's projects: their name, their logo and their design rules; an archived project answers no one, and its purge removes its shares | `access`, `archives`, `audit`, `auth`, `storage` |
| `boards` | product | Boards and their pages; a page's arrangement, zones, sections down to four levels and objects; a board's search by name; an archived board answers no one, and its purge removes its shares | `access`, `archives`, `audit`, `auth`, `projects` |
| `screens` | product | A screen's HTML file and what it loads, where the screen sits on its page, the project's variables sheet, the image shown from afar, a board's preview drawn from them, the origin of its own that serves them sandboxed, the images placed on a board, and the organization's bounds in screens and bytes | `access`, `archives`, `audit`, `auth`, `boards`, `organizations`, `library`, `projects`, `rate-limit`, `realtime`, `routing`, `storage` |
| `versions` | product | A board's history: a version per agent pass, the named ones, looking at one, restoring one, what a restore sends to the archives and takes back from them, and the automatic ones' expiry | `archives`, `audit`, `auth`, `boards`, `screens` |
| `design` | product | The design system coming out of what a board's screens draw: the survey of what they write in full, the tokens that would hold it, the files held to them, and the components one board takes from another | `access`, `auth`, `boards`, `projects`, `screens`, `versions` |
| `proposals` | product | The other ways a screen or a section could be: each kept as what it changes, put on the screen as it is now, and shown at an address of its own (0035); the links by which clients say which they prefer | `archives`, `audit`, `auth`, `boards`, `comments`, `projects`, `rate-limit`, `screens` |
| `comments` | product | Comments pinned on a screen: their threads, resolving one, handing one to the agent and what the agent answers; a thread reads the archive state of its screen, so it follows it into the archives and back | `access`, `audit`, `auth`, `boards`, `notifications`, `realtime`, `screens` |
| `live` | product | Who is on a board and where their cursor is, and a board's changes carried to everyone on it, guests included: it filters by access, where `realtime` filters by a member's role | `access`, `auth`, `boards`, `realtime` |
| `agents` | product | Agent links: their secret, their capabilities and what each is opened on, and the door that turns a link's bearer into its person's caller (`routing`'s `AGENT_DOOR`): the connector and the synced folder, through which an agent reads the outline and does every operation open to it | `access`, `audit`, `auth`, `boards`, `comments`, `projects`, `routing` |
| `start` | product | Where a new person's first board has got to: their words, what they picked to start from, the step they left it at, and its end. Begun, it makes their organization, a project and its board of their words | `access`, `auth`, `boards`, `projects`, `routing` |
| `library` | product | The library of references, ours and the same for all: real sites and apps kept in a folder shipped with the API, the nearest to a sentence, a kind, a type of screen, a device or a colour, and each one's recipe | — |
| `hosted` | product | The agent a person plugs in from the browser: its sign-in, its turns and their stream, each the caller's own, through the runner; its folder erased with the account | `agents`, `auth`, `boards`, `organizations`, `rate-limit` |

<!-- A product module's row: | `billing` | product | … | `auth` |. -->

## Cross-cutting concepts

- Modules: one process whose modules own their tables, SQL, rules and
  routes, behind their boundaries ([0007](decisions/0007-modular-monolith-api.md), [0019](decisions/0019-import-boundaries-are-one-registry-judged-resolved.md)).
- Registries: a list read whole — the operations, the error codes, the
  audit actions, the tables, the message files, the navigation — is
  assembled by one root file from each module's own file for it, one line
  per module, the template's as a product's, after a `platform` part for
  what no module owns ([0025](decisions/0025-registries-assembled-from-each-modules-files.md)).
- Tenancy: shared tables carrying `organizationId`, every statement scoped
  in the application, another organization's row a 404 ([0013](decisions/0013-one-tenancy-organizations.md)).
- Errors: RFC 9457 Problem Details with a closed list of codes ([0001](decisions/0001-problem-details-for-errors.md)).
- Lists: opaque cursors in a strict order ([0002](decisions/0002-cursor-pagination.md)).
- Writes: idempotency keys and revisions declared per route ([0011](decisions/0011-write-contracts.md)).
- The browser reaches the API only through the web app, with no CORS ([0014](decisions/0014-no-cross-origin-browser.md)).
- Scheduled work runs in a worker from a Postgres queue ([0004](decisions/0004-postgres-job-queue.md)).
- Authentication: Better Auth, in the API and on its database ([0008](decisions/0008-better-auth.md)).
- Google and Apple sign-in go through providers of our own: the web's Google by a code exchange with deadlines, the native app's Google and Apple by a posted ID token checked against the vendor's keys ([0021](decisions/0021-sign-in-by-a-posted-id-token.md)).
- The client address: read hop by hop, the edge then a CDN, each hop crossed once, by the API's first middleware ([0026](decisions/0026-client-address-by-ordered-hops.md)).
- An organization is deleted in two phases ([0006](decisions/0006-two-phase-organization-deletion.md)).
- Schema changes: Drizzle migrations generated from the schema and committed with it ([0009](decisions/0009-drizzle-generated-migrations.md)), each applied in a transaction of its own, retried on lock contention ([0024](decisions/0024-one-transaction-per-migration.md)).
- Checks of the code's shape: a check of a name is a Biome plugin, a check of what a value is reads the typed syntax tree, an import is an entry of one registry judged on the resolved graph ([0019](decisions/0019-import-boundaries-are-one-registry-judged-resolved.md)).

## Deployment

Four services behind an edge proxy: the web app, the only one of the
product's services with a public domain; the API and the worker, both from
the API's image, on the private network; and PostgreSQL. The object store's
endpoint is public too, since browsers and phones send and read files there
through presigned URLs. A release is an image per app built from `main`;
the API migrates at boot. How to run it on your own servers, with the
production checklist, is in `self-hosting.md`.

## Technical risks

| Risk | What is done about it |
|---|---|
| One PostgreSQL database holds every row, the job queue and the throttles: its outage stops everything | The API's readiness answers 503, for a platform that routes by it and for your monitor; back the database up, with point-in-time recovery |
| Drizzle is pre-1.0 | Its measured behaviour is written down and checked on each upgrade |
| Better Auth decides sign-in and sessions, and its behaviour is read from its source | Pinned exactly in every app; the API suite runs through the real instance |
