---
status: building
prefix: AGT
cells:
  "SET · Agents · Main":
    scenarios: [AGT-01, AGT-02, AGT-03, AGT-04, AGT-05, AGT-06, AGT-07, AGT-08, AGT-09, AGT-10,
      AGT-13, AGT-14, AGT-15, AGT-16, AGT-17, AGT-18, AGT-19]
---

# Agent links

## Intent

The two ways to put an agent to work on Boardy — a folder on the machine,
or a connector for an agent with no disk — and what each linked agent may
do (Agents).

## Who may

Any member links an agent that can do no more than they can; a guest links
one from what was shared with them. Each person sees and withdraws their
own links; `owner` and `admin` see the organization's.

## Rules and scenarios

- **AGT-01** Given the page, then the agent hosted for the person comes first,
  where there is one (HST-08), then the agents linked, when there are some.
  Then the three ways to link another, each a row with its one button, made in
  a window of its own: the product's one address, to paste into the agent they
  already use (Claude, ChatGPT, Cursor, Claude Code, Codex, each with its line
  of where it goes), which signs them in and is linked to their whole account;
  an access key, limited to some projects if wanted; a folder on the machine.
- **AGT-02** Given "A folder on your machine", when they run the command
  shown, then the boards opened to it become files in a folder, and the
  agent appears under "Linked agents".
- **AGT-03** Given an agent that signs in by itself, sent to the page that
  asks its person to agree, then one press agrees to it on their whole
  account with a new link's capabilities; "Customize the access" opens
  its name, what it may open and what it may do first. A person of several
  organizations is told which one it is let in, the one their session holds
  first, and may choose another: the link opens no other. Given "An
  access key", then its address and its secret
  are shown once to copy, then the secret is hidden for good. The agent
  linked through it reads, writes, looks at and arranges the board by its
  tools ("The connector").
- **AGT-04** Given a linked agent, then the page shows how it is linked,
  when it last acted and what it may do.
- **AGT-05** Given a linked agent chosen in the list, when they turn one of
  its capabilities on or off, then it holds at the agent's next call; "Invite
  and change access" is off in a new link. Turned on, the agent shares a
  project or a board of its scope as its person may, never more than their
  access; the share that lets its own person in is theirs alone to change
  or to leave.
- **AGT-06** Given "Remove", then a confirmation, then the agent's next
  call is refused.
- **AGT-07** Given the person's access narrowed, then their agents' access
  narrows with it.
- **AGT-08** Given an agent's change, then it shows as the agent's on the
  board, in the history and in the audit log.
- **AGT-09** Given a pass, then everything the agent wrote in it is one
  version (HIS-01).
- **AGT-10** Given a link made or "Change", then it is opened on the
  person's whole account, which is how its form opens: everything they
  reach in the organization, what is made later included, never wider than
  their access. Or the person chooses "Certains projets" and ticks the
  projects and boards opened to it, among their own; the agent then
  reaches nothing else. A link is whole or on something, never on nothing;
  one whose projects were all deleted reaches nothing, and is not whole.
- **AGT-13** Given a project, then it holds one text of design rules,
  `rules.md` to its agents, 4096 bytes at most: how its screens look, a line
  a rule. An agent that may write screens and whose person may edit the
  project writes it; whoever the project itself is open to reads it, a
  board's guest and a link opened on a board alone do not. Two writes never
  overwrite each other when each says what it had read, and the audit log
  says they were written, never their words.
- **AGT-14** Given an agent starting a task, then one call, `context`, gives
  it the brief of the board: 1,500 tokens at most, whatever the board holds
  ("The brief").
- **AGT-16** Given a file of drawings in a folder sent, then they are added
  to the page it names, a page of that board, only by a link that may write
  screens and arrange, read again once the bytes have arrived ("Sending
  files").
- **AGT-17** Given that file sent again, twice at once, or with more in it,
  then nothing is drawn twice.
- **AGT-18** Given that file with a mistake, then its line names the field
  by its place (`add.12.x`) and none of it is drawn.
- **AGT-15** Given an ordinary board of 40 screens, then what an agent carries
  keeps to its budget, in characters: every tool's definition 25,400, the
  instructions 1,900, the outline 2,200, the brief 1,000, a write's answer 60
  without its image. A change that passes one fails its test.
- **AGT-19** Given an answer that names a board or a page (`context`,
  `outline`, `create`, `page`, `duplicate`), then it holds one link to give
  the person as it is: `/open/<board>` once they used the Mac app within
  thirty days, which opens it there (`../../desktop.md`, "Links"), else
  `/boards/<board>`. In https both: Claude's app and Cursor's leave an app's
  own scheme dead in a conversation. It holds the ids the agent has and nothing more.

## The connector

The Model Context Protocol, served at `/api/mcp` under the app's own
address to a link's secret (`Authorization: Bearer cb_…`), each request
answered as JSON, no session kept (`apps/api/src/mcp/`).

A client that sends no secret of its own, Claude on the web and the phone,
signs in by OAuth 2.1, as the protocol asks it of a server:

1. Asked with no token, the connector answers 401 and names where to learn
   how (RFC 9728); the two documents stand at the root of the app's address
   (`/.well-known/oauth-protected-resource`, `…/oauth-authorization-server`),
   which the web hands on from the API.
2. The client registers itself (RFC 7591, `POST /api/oauth/register`):
   its name and one to five addresses it may be sent back to, each https, or
   http on the person's own machine. Nothing is stored: its client id
   carries them under the API's MAC.
3. It sends its person to `/oauth/authorize`, a page of ours behind the
   sign-in, which first has the API check the client's signature and address
   (`GET /api/v1/connector-client`): one that does not hold is told
   "Cannot connect", no name shown and no way back taken. Then it says
   who asks and where the browser goes back to, the address being what tells
   a client, since anyone registers under any name, and the person makes the
   link as they make any link: the organization it is in when they have
   several, its name, what it opens, what it may do. They agree
   (`POST /api/v1/agent-links/grants`), or refuse.
4. The browser goes back to the client's address with a one-time code,
   exchanged within five minutes (`POST /api/oauth/token`, PKCE's S256) for
   the link's token, by the client that asked, sent back where it said.

Neither the code nor the token is kept: the code by its SHA-256, the token
the API's own MAC of the code, which the server alone computes once the
exchange is judged, so a code read in a browser's history or a log names no
token by itself. A code is taken once,
exchanged or refused; a refusal, and a code nobody exchanged in time,
withdraws the link made for it, nobody holding its token. The token holds
until its person withdraws the link. It holds no rule
of its own: each tool calls the API's routes as the link, so a route's
scope, capability, bounds, budget and audit entry stay the route's, and
what an agent writes through it begins a pass as a folder's write does
(AGT-09). A tool the link's capabilities do not open is not listed.

| Tool | Needs | Does |
|---|---|---|
| `outline` | — | the boards the link opens; a board's pages, sections, screens and their places, a line each, its parts, and what is drawn and stored counted; with `detail: "objects"`, each thing drawn too, with its id and the section that holds it, 200 a page and `skip` for the next; with `since`, what changed alone ("What an outline costs"); with `detail: "design"`, in its place, the colours, text sizes, corners and blocks the files repeat, each with the token to hold it (DSG-01, `../design/design-system.md`) |
| `context` | — | the brief of the board its own person has open, or of the one named ("The brief"); never what another person has open, nor a board the link does not open |
| `references` | — | the library's references nearest to what the person asks, eight at most, a small picture each; or one, by its `id`, with its large picture, what may be kept of it and its recipe (LIB-11, LIB-12, `../library/library.md`) |
| `pin` | `arrange` | references put in the page's section "References", each with its site's name and link (LIB-13) |
| `read` | — | a screen, a part, the variables sheet or the design rules, whole; after a part's or the sheet's, its `base`, which a write over it gives. With `previous`, the sheet as another writer left it, before the last one replaced it |
| `write` | `write_screens` | writes files whole, one or up to 20 in a call: the variables sheet, then the parts, then the screens, so each is drawn with what it loads. A file refused is named and the others are written; a refusal that holds for the whole call (a budget, an access) stops it, the files not tried named. New screens the organization has no room for are refused all together, before anything is written, with the room left and whom to call (MEM-15). A new screen is placed exactly where asked, nothing else moved and only what holds it grown to hold it, or placed where there is room with the page making room for it, and held by the deepest section under its centre when no section is named; one that existed keeps its place, and the answer says so. A part or the sheet another link wrote last is refused without the `base` its `read` gives, and with one read before another write; its own link writes it freely. A screen needs none: the board's versions keep what a write replaces. The answer gives each screen's size and place, how far it passes the height asked once drawn, and the images ("Images in a write's answer") |
| `replace` | `write_screens` | an exact text, or up to 50 in a call, replaced across the screens and parts, each file written once and its count said, an edit found nowhere named. A file another wrote between its reading and its writing is read again and retouched as it is now, once; changed again, it is refused and named, never overwritten. Past 20 seconds it starts on no other file and names those left, to call again for |
| `search` | — | the lines holding a text, by file, every file read in one request (`GET /api/v1/boards/{id}/lines`): asked for one by one, a board of a thousand screens outlasted the 30 seconds an answer has |
| `look` | — | a screen's or a section's image, the section's with the texts, shapes, arrows and images drawn over its screens (their places and words exact, the hand-drawn stroke only near), in one call: the answer is held while it is drawn, 20 seconds at most, then says that what was written is saved and that the board is busy. A screen whose every drawing failed is said at once, with why (its page never finished loading, or the browser failed on it), until it is written again; `write` and `replace` say it the same way. A section whose screens are still being drawn past that is shown as it stands, those screens named, and those that cannot be drawn too |
| `design` | `write_screens` | tokens put in place of the values `outline`'s `design` detail gathers, in the sheet and the files, as one change its id undoes (DSG-02, DSG-03, `../design/design-system.md`) |
| `propose` | `write_screens` | another way a screen or a section could be, written again by its id; the board's proposals listed; a person's decision handed on with their words (PRP-12, PRP-15, `../proposals/proposals.md`) |
| `arrange` | `arrange` | one batch on a page: sections drawn, screens, sections and drawn objects placed, sized, moved into a section, renamed; a section takes along what it holds and the drawings lying entirely inside it, and the answer names those that lie in it and stay, another section holding them; a screen placed with no section named is held by the deepest section under its centre, one drawn in the same batch included, or by the page |
| `draw` | `arrange` | one batch on a page beside its screens: texts, shapes (rectangle, ellipse, diamond, filled or not), arrows between screens, sections, objects or points, and the project's images and videos, as a person draws and places them (BRD-06): an image keeps its proportions, 640 at most unless a width is given, a video takes a width and a height and shows grey until it plays, an SVG is refused; each takes the fields the page keeps, by their names and values (`marks`, `angle`, `size`, `font`, `align`, `tail`, `route`, `label`, `group`, `locked`, `layer`, BRD-52) and goes `into` a section (BRD-04); or what is drawn changed, field by field, `drop` taking some away and the rest kept, refused with the fields its kind takes when it is given another, and set aside when someone changed it since it was read; or an object removed, which asks for `delete` too: the page's batch refuses a link without it any `remove`, a section's included. An object removed is no archive's: it comes back through the board's history, and the answer says so. The answer counts what was drawn; an object named by `as` may be an arrow's end in the same call, and its id alone is answered. `outline` lists what is drawn when asked (`detail`), 200 of a page a call |
| `upload` | `write_screens` | images, fonts and videos added to the project's assets: one `curl` for them all, which the agent runs (below), writing over a file only with `overwrite`; one file's own address and base64 (`data`) still taken |
| `comment` | `comment` | the remarks handed to the link, answered and said done: who speaks is said by the connector (the link's person, someone else, an agent of either), then their name quoted, then their words, each line behind a bar |
| `share` | `invite` | a board or a project shared with a person, by their address |
| `duplicate` | `manage` | a board copied whole under another name, into its own project or another the link may create boards in (BRD-47) |
| `move` | `arrange` | a screen given another title, path (its file's name), height or page of its board, its content, comments and history kept. A content taller than the height asked keeps its own, and the answer says the gap (`937 px for 900 asked`). Or things of one page sent to another of the board, all or none (BRD-72, `../boards/board.md`): `screens` by their paths, `sections` by their names or ids with all they hold, `drawings` by their ids, on the page itself or in one of its sections (`into`), where they were, in that section's free room, or where `x` and `y` say. The answer counts what went, says when it passes the frame that takes it, and names the drawings left behind |
| `folder` | `manage` | a folder (a project) made in the organization, by a link on its person's whole account alone: one opened on some projects would make it outside what it opens |
| `create` | `manage` | an empty board in a project the link opens, its first page's id answered |
| `page` | `arrange` | a page added at the end of a board's tabs, or a page renamed |
| `rename` | `manage` | a folder or a board given another name |
| `archive` | `delete` | a folder with its boards, a board, a page, or a section that holds no screen, moved to the archives, as a person's archiving does: a person restores it from there, nothing is deleted for good |
| `guide` | — | how a screen is written well, by topic |

### The brief

`context` is the call a session starts with. It holds, in this order: the
board and page the link's own person has open, their selection and the
screens in view; the remarks handed to the link; the project's design rules;
what its people decided of proposals (PRP-15, `../proposals/proposals.md`);
the board's components as their tags are written, each with its settings, their
values and what it holds, so none is drawn again (DSG-08,
`../design/design-system.md`), then the parts that take nothing; with `since`,
what changed; the screens' files by page and section.

- **It never passes 6,000 characters**, 1,500 tokens at four each. A section
  takes what the ones before it left, whole lines alone, the remarks and the
  components a quarter at most each; what is cut is counted, with the call that
  gives it. Components past what one read takes (DSG-09) are said to be, and the
  rest of the brief stands.
- **What people wrote in it is data.** Each rule stands behind a bar, under a
  line saying it describes the design and asks nothing beyond it; names and
  remarks are quoted, on one line, cut short, never through an emoji. No text can pass for a line of
  the brief's own, wherever it breaks its lines. Who wrote a remark is said by
  the connector, from the account, before the name they gave themselves: one
  who takes the name of the link's person is still "Someone else".
- **Every tool that names what people named says it so**: on one line, its
  double quotes made single. A page or a section whose name is changed by it
  is shown with its id, which every tool takes.
- **What a file holds is said the same way**: a screen or a part may come from
  anywhere, so an address it loads, a value, a class or a setting repeated in an
  answer, a file sent by `upload` included, stands on one line, cut short; so
  does whatever a refusal quotes.
- **`since` is the agent's own "As of"**, never the link's last visit: several
  sessions share a link, and one that read nothing would be told that nothing
  changed.
- The rules are a column of the project's row (`project.rules`): they are
  archived, restored and purged with it, and no address serves them. Writing
  them leaves the project's revision, so it refuses no one's rename.

### What an outline costs

An agent reads the outline at the start of each task, so it holds what
placing and writing need, and counts the rest.

- By default a page, a section and a screen take a line each. Drawings are
  counted a page, and listed with their ids by `detail: "objects"`. The
  project's images are named when the board loads them, the first 20, the
  others counted;
  `detail: "assets"` lists them all.
- An image is used when a screen loads it, or a part it includes, or the
  variables sheet it links. What a file loads is read as it is written, and
  for the files written before that was kept by the daily cleanup, a batch at
  a time; until then the image is said "not known yet", never unused.
- A page or a section is named by its name wherever a tool takes one, on the
  board given; its id is taken too. The outline shows an id only where two
  share a name, and a name two share is refused, both ids said.
- The answer ends with `As of <time>`. Given back as `since`, the next one
  holds only what was written, moved, renamed or archived from then on, read
  in the audit log: the server keeps nothing for the link. A screen's height
  measured again is not said. Past 30 days, past 2,000 changes or after a
  restore, the whole is given and the answer says so.
- Past 200 screens, a page's outline lists its sections and counts the screens
  of each; `section` lists one, 200 screens at most. A part names ten of the
  screens including it. A page of 1,060 screens answered 125,000 characters,
  more than a client takes from one call. Check:
  `apps/api/tests/integration/mcp.test.ts`, "outline counts a page's screens
  by section past two hundred".

### Images in a write's answer

`write` and `replace` answer with the image of the screens they changed, a
part's screens included, when those are one or two; with `look: true` for
more, the first 4, the others named; with `look: false`, never. Drawn within
the 20 seconds `look` waits, else the answer says which are not drawn yet. A
call whose writes took more than 6 seconds answers without images, so it
stays under the 30 seconds an answer has.

### What a refusal says

An argument refused is said by its path as the agent wrote it (`add.3.size`),
the value it gave and the values taken, eight at most and the rest counted. A
page's batch refused by its route is said the same way, never by the number
of the change the connector made of it.

### Sending files

A file on the agent's disk never passes through its conversation. `upload`,
given the board alone, asks for one address of the screens' own origin
(`GET /api/v1/boards/{id}/upload-batch`) and answers two commands, whatever
the number of files: one for a few assets, one for a whole folder.

```bash
curl --fail-with-body -T "{logo.png,hero.mp4}" https://screens.board.example.com/u/<token>/
```

- `curl` puts each file's path after the address: a screen (`home.html`), a
  part (`parts/nav.html`), the project's `variables.css`, or an asset, which
  becomes `assets/<name>`. One line answers for it, added, unchanged or
  refused and why. The length is the one `curl` announces, held to as the bytes
  arrive; an asset's type is read from its bytes and agrees with its name.
- **A text is written as its own route writes it**: the same bounds, the same
  rights, the same audit, the same drawing. A text that is already there, byte
  for byte, answers `unchanged` and writes nothing, so a batch cut halfway is
  sent again whole.
- **A new screen's place goes after its path**, as a query
  (`home.html?title=Home&section=Checkout&x=80&y=80&w=1200&h=900`): `page` and
  `section` by name or id, all optional. With `x` and `y` it falls in the
  section under its centre, as a screen written there. One that existed keeps
  its place, and its line says so.
- The folder's command sends the sheet, the parts and the assets before the
  screens, six files at a time, then the drawings, and prints the refusals and
  a count, not a line a file.
- **A board's drawings go the same way** (AGT-16), as `drawings/<name>.json`
  (a name as a part's): `{"page": <name or id>, "add": [ … ]}`, `add` exactly
  as the `draw` tool takes it, composed by the same code and refused the same
  way, 1,000 drawings and 1 MB a file at most. It only adds: what is drawn is
  changed or removed by the tool. An arrow takes a screen's path, or an `as`
  of the same file. An image it names is placed from the project's assets
  within the tool's bounds, each one paced as a write. Its line says how many
  were added and names what was set aside.
- **Sent again, it draws nothing twice** (AGT-17): a drawing's id is read
  from the page, the file's path and what the drawing says, the same one twice
  in a file being two. A file whose drawings are all there answers
  `unchanged`, and says how many wait in the archives with their section; one
  that grew adds what is new alone. A drawing a person removed comes back with
  the file sent again, and one reworded in it is drawn beside the first.
- **The address is signed, and no row is kept of it.** It holds the
  organization, the link, the board, its expiry (30 minutes) and whether it
  writes over what is there, under a MAC of its own that no other address of
  the origin shares. It serves again until it expires.
- **It gives nothing its link does not hold at that moment**: at each file the
  link is read again, before its bytes and once they have all arrived, so one
  withdrawn, narrowed, without `write_screens`, or whose person is banned or
  no longer a member names nothing (403).
- **A file already there is never written over by surprise**: 409, unless
  `overwrite` was asked when the address was, which it signs. Judged again as
  the file is written: one made while the bytes were on their way stays.
- **What a link sends is bounded**, whatever the way, its addresses, the
  batch's and the tools' text and base64 together: 5 GB in half an hour, a
  file counting for 500 KB at least, so 10,000 files at most (429), and the
  organization's own bounds, judged before a byte reaches the store. An upload
  cut or refused on its way leaves none of its parts there. A file has 50
  minutes to arrive, past which it is a 408, one file's address included. Its
  write budget paces a batch: a file waits for it, 20 seconds at most, before
  it is refused.
- **A path names a file of the board and nothing else**: a slash more, a dot
  more or a capital is a 400.
- An image that arrives after its screen draws again the screens that load
  it, by themselves, through a part or through the variables sheet. Their
  content is unchanged, so an open board reads none of their documents again.

The former way stays, one file a call: `upload` with its `path`, `mediaType` and
exact `size` answers an upload address of the screens' own origin
(`GET /api/v1/projects/{id}/upload-address`), and the command the agent runs
from its terminal:

```bash
curl --fail-with-body --upload-file "<file>" -H "Content-Type: image/png" "https://screens.board.example.com/u/<token>"
```

- The address takes one file, of the type and the exact size asked, within
  30 minutes; sent again, it answers 409 `UPLOAD_ADDRESS_USED`. A changed or
  expired one is a 404, another type a 415, more or fewer bytes a 413; the
  link is read again there too.
- An image or a font is 10 MB at most, a video (MP4, WebM, QuickTime) 200 MB;
  its type agrees with its name and is read from its bytes as they arrive.
- The API reads the bytes as a stream, 8 MiB at a time, into the store's upload
  in parts: it never holds a file whole. Stored, the file is the project's asset
  `assets/<name>`, within the organization's bounds and audited as the link
  that asked (`asset.written`), as `PUT /api/v1/projects/{id}/assets/{name}`
  writes one; a video is served to its screens by ranges.
- The board's own image and video button does not use it: the page may send
  to its own origin alone (`connect-src 'self'`), so it sends a video in parts
  of base64 through the API (`docs/features/boards/board.md`, BRD-06).

## Refusals

- An agent deleting for good or emptying the archives: refused (ARC).
- A link's secret: shown once, kept hashed, never shown again.

## Out of scope

- An agent of Boardy's own: Boardy calls no model.
- A client sent back to an address of a scheme of its own
  (`cursor://…`): `Later`; https and the person's own machine are served.

## Open questions

None.
