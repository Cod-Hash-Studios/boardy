# The demo world

The people, the organization and the rows every screen of the product shows,
and every figure it shows: one list, which the seed creates. A screen shows
this world and no other — its names, its figures, its dates — so the
screens read against one page: a number a message shows is one this page
writes (a guideline; `tests/demo-world.test.ts` checks the page parses and
the seed reads it).

A screen that needs a person, a row or a figure this page lacks adds it here
first. A product writes its rows in its default language, the one its
screens are written in: the template's is French
(`DEFAULT_LOCALE`), so its rows are French. A section a seed reads holds one fenced `json` block, read by
`scripts/demo-world.ts`, and is the one list of what it holds: the prose
around it counts nothing the block does not hold, and no table repeats it.

## People

Four people, each signing in with the code `AUTH_TEST_OTP` holds on a fresh
preview (`bun run preview --fresh --seed`). The platform admin is one
because the preview runs with their address in `ADMIN_EMAILS`; the others
belong to the organization below, with the role their key names. Their
one home is `DEMO_PEOPLE` (`apps/web/src/modules/auth/demo-people.ts`), which
the seed and the dev sign-in build in. Wherever the API publishes its test
code, a local stack and never a deployment, `/<locale>/dev-login` signs in as
one in a click. Their addresses are on `example.com`, which receives no mail:
the API never hands a message to one to Resend.

```json
{
  "owner": { "email": "owner@example.com", "name": "Olivia Owner" },
  "admin": { "email": "admin@example.com", "name": "Adam Admin" },
  "member": { "email": "member@example.com", "name": "Maya Member" },
  "platformAdmin": { "email": "platform@example.com", "name": "Paul Platform" }
}
```

## Organization

One organization, `Demo`, its address `demo`: the owner made it, and invited
the admin and the member into it. Its members are three.

```json
{ "name": "Demo", "slug": "demo" }
```

## Boardy's world

What Boardy's screens show: the agency
and its project, not the template's `Demo`. The seed still creates the
template's people and organization (the blocks above): it is rewritten to
this world at the build, the people keeping their addresses (planner,
AGE-274).

| Who or what | In the screens | Seed's counterpart |
|---|---|---|
| Nathaniel, `owner`, "N" | the organization's owner | `owner@example.com` |
| Julian, `editor`, "Ju" | a member who edits | `admin@example.com` |
| Jérôme, `editor`, "Jé" | a member who edits | `member@example.com` |
| Camille, a guest, "C" | the client, `comment` on Pomelo | `camille@example.com`, "Projects" below |
| Cod'Hash, "CH" | the organization | `Demo` |
| Pomelo | its project | "Projects" below |
| Dovetail, Maple Lane, Carafe | its other projects, 2, 3 and 1 boards | "Projects" below; their boards, "Boards" below |
| Maquettes app, 3 pages, 460 screens | Pomelo's main board | "Boards" below: its pages, zones and sections; "Screens": its screens, parts and variables sheet |
| Parcours d'inscription, Site vitrine, Explorations | Pomelo's other boards | "Boards" below |
| Claude Code · MacBook de Nathaniel | an agent linked by a synced folder | "Agents" below |
| Claude · Julian | an agent linked by the connector | none yet |

## Projects

The organization's projects, made by the owner (`scripts/seeds/projects.ts`), and Pomelo shared
with Camille, her invitation waiting: her first sign-in's onboarding opens it (ONB-03).

```json
{
  "projects": [
    { "name": "Pomelo", "logo": { "color": "#ff7a45" } },
    { "name": "Dovetail", "logo": { "color": "#0b8a6a" } },
    { "name": "Maple Lane", "logo": { "color": "#5b3df5" } },
    { "name": "Carafe", "logo": { "color": "#1971c2" } }
  ],
  "guest": {
    "email": "camille@example.com",
    "name": "Camille",
    "project": "Pomelo",
    "access": "comment"
  }
}
```

## Boards

Each project's boards, made by the owner (`scripts/seeds/boards.ts`), each page's zones and
the sections they hold, down to four levels (BRD-03). Maquettes app holds 3 pages, 2 zones and
8 sections; its 460 screens are "Screens" below.

```json
{
  "boards": [
    {
      "project": "Pomelo",
      "name": "Maquettes app",
      "pages": [
        {
          "name": "Application",
          "zones": [
            {
              "name": "Onboarding",
              "sections": [
                { "name": "Bienvenue" },
                {
                  "name": "Inscription",
                  "sections": [{ "name": "Profil" }, { "name": "Préférences" }]
                }
              ]
            },
            {
              "name": "Jeu",
              "sections": [
                { "name": "Accueil" },
                {
                  "name": "Collection",
                  "sections": [{ "name": "Fiche Pomelo", "sections": [{ "name": "Évolutions" }] }]
                }
              ]
            }
          ]
        },
        { "name": "Tablette" },
        { "name": "Explorations" }
      ]
    },
    { "project": "Pomelo", "name": "Parcours d'inscription" },
    { "project": "Pomelo", "name": "Site vitrine" },
    { "project": "Pomelo", "name": "Explorations" },
    { "project": "Dovetail", "name": "Dossier patient" },
    { "project": "Dovetail", "name": "Prise de rendez-vous" },
    { "project": "Maple Lane", "name": "Application mobile" },
    { "project": "Maple Lane", "name": "Site vitrine" },
    { "project": "Maple Lane", "name": "Back-office" },
    { "project": "Carafe", "name": "Menu en ligne" }
  ]
}
```

## Agents

The owner's synced folder, made by the owner through `POST /api/v1/agent-links`
(`scripts/seeds/agents.ts`): every capability but `invite`, scoped to Pomelo. Its secret is kept
in memory for the seed's run alone, for "Screens" below, which writes through it with no cookie.
The connector's link, "Claude · Julian", comes with `agents` lot 2.

```json
{
  "folder": { "name": "Claude Code · MacBook de Nathaniel", "kind": "folder", "project": "Pomelo" }
}
```

## Screens

Maquettes app's 460 screens, written by the owner's folder link ("Agents" above) through
`PUT /api/v1/boards/{id}/screens/{path}` (`scripts/seeds/screens.ts`) as small placeholder files: each links the project's variables sheet
and `fonts/inter.css`, includes the board's navigation part, `parts/nav.html`, and links the next
screen of its section, so the prototype plays them. A section's screens sit in a grid inside it,
which the seed sizes to hold them; the zones and sections of "Boards" grow with them. Their images
are drawn by the worker once written.

```json
{
  "board": "Maquettes app",
  "variables": ":root { --pomelo-orange: #ff7a1a; --pomelo-ink: #1d1b26; --pomelo-paper: #fff8f0; --radius: 16px; }",
  "parts": [
    { "name": "nav.html", "html": "<nav style=\"display:flex;gap:16px;padding:12px 20px;background:var(--pomelo-ink);color:#fff;font:600 14px Inter\"><span>Pomelo</span><span style=\"margin-left:auto\">Menu</span></nav>" }
  ],
  "pages": [
    {
      "name": "Application",
      "frame": { "w": 390, "h": 844 },
      "sections": [
        { "name": "Bienvenue", "count": 20 },
        { "name": "Inscription", "count": 24 },
        { "name": "Profil", "count": 30 },
        { "name": "Préférences", "count": 26 },
        { "name": "Accueil", "count": 40 },
        { "name": "Collection", "count": 60 },
        { "name": "Fiche Pomelo", "count": 50 },
        { "name": "Évolutions", "count": 50 }
      ]
    },
    { "name": "Tablette", "frame": { "w": 1024, "h": 768 }, "count": 100 },
    { "name": "Explorations", "frame": { "w": 390, "h": 844 }, "count": 60 }
  ]
}
```

## Comments

Maquettes app's threads, pinned and answered through `comments`' routes
(`scripts/seeds/comments.ts`), each remark written as the person it names: three open on its
first page, one of them handed by the owner to their synced folder ("Agents" above), and two
resolved, which stay readable among the resolved ones (CMT-01 to CMT-08).

```json
{
  "board": "Maquettes app",
  "threads": [
    {
      "screen": "Accueil 1",
      "x": 0.5,
      "y": 0.82,
      "handed": true,
      "remarks": [
        { "by": "admin", "body": "Le bouton principal est trop bas : on ne le voit pas sans défiler." },
        { "by": "owner", "body": "D'accord, je le confie à l'agent." }
      ]
    },
    {
      "screen": "Profil 3",
      "x": 0.3,
      "y": 0.2,
      "remarks": [{ "by": "member", "body": "La photo de profil est coupée sur les petits écrans." }]
    },
    {
      "screen": "Collection 12",
      "x": 0.7,
      "y": 0.45,
      "remarks": [
        { "by": "admin", "body": "On garde trois cartes par ligne, ou deux ?" },
        { "by": "member", "body": "Deux : à trois, les noms sont tronqués." }
      ]
    },
    {
      "screen": "Bienvenue 1",
      "x": 0.5,
      "y": 0.3,
      "resolved": true,
      "remarks": [
        { "by": "owner", "body": "Le logo est flou ici." },
        { "by": "admin", "body": "Remplacé par la version vectorielle." }
      ]
    },
    {
      "screen": "Inscription 2",
      "x": 0.4,
      "y": 0.6,
      "resolved": true,
      "remarks": [{ "by": "member", "body": "Le champ e-mail n'a pas de libellé." }]
    }
  ]
}
```

## Versions

Maquettes app's state as the seeds above left it, named by the owner through
`POST /api/v1/boards/{id}/versions` (`scripts/seeds/versions.ts`): the first line of its history
(HIS-03). The automatic ones come with use: an agent's pass, half an hour with no change by hand, a
restore.

```json
{ "board": "Maquettes app", "named": ["Maquettes de départ"] }
```

## Who is on a board

Nobody is stored there (`live`: nothing kept of who looked), so the seed
writes no row for it: two people open Maquettes app side by side, each in a
browser of their own (or a private window), the owner in one, the admin in
the other (`/fr/dev-login`), and see each other's avatar in the board's bar,
their cursor on the page, named, and a zone dragged as it moves (BRD-08).

## Interface figures

The numbers the interface itself shows, whatever the data, written here as
the code holds them: most are values of `LIMITS`
(`packages/types/src/limits.ts`), the others its messages'
(`apps/web/messages/`, and each module's `messages/`).

| Figure | Value | Held in |
|---|---|---|
| The sign-in code's digits | 6 | `LIMITS.signInCodeDigits` |
| The minutes a sign-in code lasts | 5 | `LIMITS.signInCodeMinutes` |
| The tries a sign-in code allows | 3 | `LIMITS.signInCodeAttempts` |
| The hours an invitation lasts | 48 | `LIMITS.invitationHours` |
| The hours a deletion of an account waits | 24 | `LIMITS.accountDeletionHours` |
| The days an AI proposal is kept | 90 | `LIMITS.aiProposalKeptDays` |
| The shortest name of a person | 2 | `LIMITS.personNameMin` |
| The longest name of a person | 100 | `LIMITS.personName` |
| The shortest name of an organization | 2 | `LIMITS.organizationNameMin` |
| The longest name of an organization | 100 | `LIMITS.organizationName` |
| The longest address of an organization | 60 | `LIMITS.organizationSlug` |
| The page not found | 404 | the router, `common.notFoundTitle` |
| The sign-in code's placeholder | 000000 | `auth.codePlaceholder` |
