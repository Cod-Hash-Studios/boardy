# Glossary

<!-- One term per row, alphabetical: the word the product, the code and the
conversation all use, the identifier the code gives it, and the synonyms not
to use. A synonym no screen may show is marked `(in the interface)`, which
the review refuses on a screen;
the others are prose for the reader. A product adds its own
terms here. A term whose identifier reads "stage 3" has no code yet: the
contracts name it. -->

| Term | Meaning | Code identifier | Not to be called |
|---|---|---|---|
| Access | What a person may do on a project or a board: `view`, `comment` or `edit`. A member's role gives it on every project of the organization; a share gives it to a guest on one project or one board | stage 3 | permission level, right |
| Account | A person known to the product, signed in by email code, Google or GitHub; it may belong to no organization | `user` table, `UserProfileDTO` | profile (the part of it a person edits); Better Auth's `account` table is a linked sign-in method, not this |
| Active organization | The organization a session holds: where an address that names none opens, and what a request that names none acts in. A tab shows its address's, whichever it is ([0039](decisions/0039-a-tab-shows-the-organization-its-address-names.md)). A guest's is the organization of what was shared with them | `session.activeOrganizationId`, `ORGANIZATION_HEADER` | current workspace (in the interface) |
| Agent | A coding agent — Claude Code, Cursor, Codex, Claude on the web — acting for one person through an agent link. Boardy runs none of its own | stage 3 | bot, assistant, AI (in the interface) |
| Agent link | What lets an agent act for a person on the projects and boards that person opened to it, by a synced folder or the connector, with its capabilities, until it is withdrawn | stage 3 | integration, API key, token |
| Agent pass | One run of an agent on a board, from its first write to its last. It makes one version | stage 3 | session (a sign-in's), run, job (the queue's) |
| Archives | Where what was deleted in an organization waits 30 days, restorable | stage 3 | trash, bin (in the interface) |
| Audit entry | A record of one change inside an organization: who acted, on what, when | `auditLog` table, `AuditEntryDTO`, `recordAudit()`, `AUDIT_ACTIONS` | event, activity |
| Board | A set of pages of mockups inside a project | stage 3 | file, canvas, whiteboard (in the interface) |
| Capability | One thing an agent link lets its agent do: write screens, arrange a board, comment and handle comments, delete and restore, manage projects and boards, invite people and change an access | stage 3 | permission (an organization's), scope |
| Comment | A remark pinned on a screen, with its thread, that a person may hand to the agent | stage 3 | annotation, note (an object) |
| Connector | The remote MCP door by which an agent with no disk reaches the projects and boards opened to it | stage 3 | plugin, integration |
| Feature | One thing a person can do, specified in `docs/features/<module>/` (`docs/README.md`) | a spec's `prefix` | story, epic |
| Guest | A person given an access on one project or one board by a share, who is no member of its organization | stage 3 | external, client (a guest is often one, not always), viewer (a role) |
| History | The versions of a board, in order | stage 3 | changelog, timeline |
| Impersonation | A platform admin acting as another person, for a bounded time | `IMPERSONATION_PATHS`, `LIMITS.impersonationMinutes` | login as (in the interface), sudo |
| Invitation | An email offering a person a role in an organization, until it expires | `invitation` table, `INVITATION_ROLES` | invite link (in the interface); a share (onto one project or board) |
| Member | An account that belongs to an organization, with a role in it | `member` table | user (an account may belong to none); guest |
| Module | A capability of the API that owns its tables, SQL, rules and routes (`docs/README.md`) | `apps/api/src/modules/<name>/` | service, domain |
| Object | What is drawn on a page and is neither a screen, a section nor a zone: an arrow, a note, a shape, an image | stage 3 | element, layer |
| Organization | The tenant: every row the product keeps for a customer belongs to one | `organization` table, `organizationId` | workspace (in the interface), account |
| Outline | A board as an agent reads it: one line per screen, with its section and its file | stage 3 | plan, map, index |
| Page | A surface of a board, one of its tabs, holding zones, sections, screens and objects. A page of the web app is named by what it is: the sign-in page, a public page | stage 3 | tab, artboard, canvas |
| Platform admin | A person who manages every account from outside any organization | `PLATFORM_ADMIN_ROLE`, `isPlatformAdmin()`, `ADMIN_EMAILS`; the audit actor kind `operator` when acting on an organization | operator in prose, superuser, admin alone (an organization has admins) |
| Platform event | A record of a platform admin's action or of a deletion that belongs to no organization, written to the log | `recordPlatformEvent()`, `PlatformEvent` | audit entry |
| Preview | The image of a board, drawn from its screens, that its project's home shows | stage 3 | thumbnail, screenshot |
| Project | What an organization works on: its boards, its logo, its variables sheet and the guests it is shared with | stage 3 | workspace, folder, team (in the interface) |
| Prototype | A board's screens played full size, going from one to the next through the screens' own links | stage 3 | demo, presentation |
| Role | What a member may do in an organization: `owner`, `admin`, `editor`, `commenter` or `viewer` | `ORGANIZATION_ROLES`, `ORGANIZATION_PERMISSIONS` | permission level; access (on one project or board) |
| Scenario | One observable outcome of a feature, `<PREFIX>-NN`, proven by a test (`docs/README.md`) | the test title's leading identifier | test case, acceptance criterion |
| Screen | One mockup: one HTML file an agent writes, shown live on a page | stage 3 | frame, artboard (in the interface); page |
| Section | A named area of a page that holds screens and other sections, down to four levels | stage 3 | group, frame, folder |
| Share | An access given on one project or one board to an address, which makes its person a guest unless they are a member of the organization. The developer guide's "share" — a module's part of a registry — is another word, never shown | stage 3 | invitation (into an organization), grant |
| Synced folder | A folder on a person's machine that mirrors a project: its outline, one file per screen, its variables sheet. An agent edits the files and the board follows | stage 3 | local copy, clone, repository |
| Variables sheet | The one stylesheet of variables a project's screens share: colours, type, radii | stage 3 | tokens, theme (the interface's own), design system |
| Version | A state of a board that can be looked at and restored, made by an agent pass, by a person's changes by hand once they pause, by a person naming one, or by a restore | stage 3 | snapshot, backup, revision (a write contract's) |
| Zone | The top level of a page's arrangement: a named area that holds sections | stage 3 | group, lane |
