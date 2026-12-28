# The desktop app

A shell around the web app, not a second app: every page it shows is the
product's own, served by the web app's origin.

## What a page may do

A page is the web app's, and is trusted no more than a browser trusts it.

- It runs in Chromium's sandbox, its context isolated, with no Node: nothing
  of the shell is in its reach (`src/hardening.ts`). Its preload gives it one
  object, `window.boardyDesktop`, which asks for the agents of the machine
  and nothing else ("Agents of the machine").
- It stays on the product's origin. A link, a redirect or a new window to
  another https, http or mailto address opens in the system's browser; every
  other scheme goes nowhere (`src/guards.ts`).
- Of the machine it may copy to the clipboard and fill the screen. Every
  other permission is refused, one Electron adds later too.
- Of the machine's files it reads what the person drops on it or picks, as
  in a browser: the bytes and the name, never where the file stands nor what
  stands beside it. A link dropped by itself reads as what it points to; one
  inside a dropped folder is not followed. Until it is left, the page may read
  what was dropped again, as it then stands. It writes nothing, and a handle
  that it would keep reads nothing, `fileSystem` being a permission refused
  like any other.
- Its content security policy is the web app's, left as served.

A packaged app is closed by Electron's fuses (`electron-builder.json`): it
runs no script as Node, reads no `NODE_OPTIONS`, opens no inspector of its
process, loads its own archive alone and checks it, and encrypts its cookies.
It forgets every switch of Chromium's it is started with, and the variable
that keeps its connections' keys (`src/hardening.ts`): with one, any program
could open its pages to an inspector, write the session to a file or send it
to another host. So a person cannot start it with one either, to turn off
the graphics card for example.

A developer's run (`bun run start` in `apps/desktop`) reads
`BOARDY_DESKTOP_ORIGIN`; a packaged app reads no variable. The Electron
binary is fetched by the first run, never by `bun install`.

The app is no part of a deployment: no image holds it. Its packages are made
by `bun run package` in `apps/desktop`.

## Windows and tabs

A window is a strip of tabs over one document. The strip, the palette and
what stands in place of a document (signed out, no answer) are a page of
the shell's own, served by its own scheme under a policy that lets nothing
else in; it has a preload of its own, whose every message is checked by a
schema (`src/shell/`).

- A tab opens beside the one shown; a new window the web app asks for is a
  tab. A page a tab showed stays loaded, so going back to it is immediate.
- The windows, their places and their tabs are found again at the next
  start (`windows.json`, in the app's data folder). A tab found again loads
  when it is first shown. A file unread opens the home; a tab unread or of
  another site is dropped, alone; a window whose screen is gone opens where
  the system puts one.
- The menu and the palette (`Cmd` or `Ctrl` and `P`) do the same actions
  (`src/menu.ts`). A page hears a key first and may keep it, so the board's
  shortcuts win; the menu has no zoom, which is the board's.
- A file held over a tab opens it, to be dropped on its page. The strip
  takes nothing but its own tabs, and a page that takes no file stays.
- The keyboard is the page's again as soon as a tab is chosen, and the
  shell's only while it stands over the page. A window behind takes none.
- A page holding unsaved changes is asked before its tab closes, a quit
  included. One that stays keeps its window, with every tab.
- On a Mac, while the web app's theme is the glass one (its `board-theme`
  cookie, read by `src/glass.ts`), the desktop shows blurred through the strip,
  and through a page wherever it paints nothing. Every window follows the
  cookie at once, which the web app's proxy writes for a person who chose no
  theme: glass is the default. A person who asks the system for less transparency keeps an
  opaque window, as Windows and Linux do.

## What the disk keeps

A board seen before opens from the disk, by the web app's own stores
([decision 0031](decisions/0031-a-screen-s-page-is-kept-on-the-machine-and-written-into-a-shell.md)):
the shell adds no second copy, which would answer a page without its signed
address. It holds two things the web app cannot:

- *A bound.* What Chromium keeps of the files a page reads stops at 256 MB,
  the least recently read going first (`src/cache.ts`). The web app bounds
  its own stores.
- *The end.* No screen outlives its session. The session's cookie gone, or
  the look for news answered that no one is signed in, the shell empties the
  web app's stores, the pages' files and Chromium's cache: a session ended
  from another device leaves no more behind than a sign-out pressed here. It
  does so before a sign-in too, which may be another person's, and with no
  one signed in as it starts and as it quits, which waits for it. Only the
  cookie of the product's own host counts: a screen shows pictures of other
  sites, and each may set and end cookies there. The preferences and the tabs
  stay, as the person finds them once back.

## Signing in

The person signs in where they are signed in already, their browser, and
the app never shows a sign-in page of its own (RFC 8252):

1. The app draws a verifier and a state, and opens `/desktop/authorize` in
   the system's browser with the state and the verifier's SHA-256 (PKCE).
2. The page says which account the app will open with, and waits for a
   press: any program can open the page, and only the person knows whether
   they asked.
3. `POST /api/auth/desktop/authorize` answers the one address a code is ever
   sent to, on the app's own scheme (`DESKTOP_SCHEME`,
   `packages/types/src/modules/auth/desktop.ts`).
4. The app checks the state is its own, then exchanges the code and the
   verifier (`POST /api/auth/desktop/token`) for a session of its own, in an
   `HttpOnly` cookie alone.

A code refused, or one the network lost, shows a panel that says the
person is not signed in yet and starts the four steps again. A link this app
did not ask for shows nothing: any program can send one.

A code lives `LIMITS.desktopCodeMinutes`, is kept as its hash, and is spent
by the first exchange, refused or not. Every refusal reads the same. The
session keeps the date of the sign-in it came from, so it never outlives
`LIMITS.sessionMaxDays`; the browser signed out or the account suspended
before the exchange, there is none. Signing out of the browser afterwards
leaves the app signed in: the two sessions are two devices.

`@better-auth/electron` is not used: it hands the session over without
asking the person, answers its token in the body, keeps the code readable
in the database, and starts the session's lifetime again.

## Agents of the machine

The app finds Claude Code and Codex where the person installed them, and has
them draw on a board with the plan the person already pays for, or draws with
a key of their own ([decision 0041](decisions/0041-a-page-asks-the-app-for-the-agents-of-the-machine.md)).
The contract with the pages is
`packages/types/src/modules/agents/local.ts`; the app's half is `src/agents/`,
and what it shares with the agent hosted for a browser
([the feature](features/hosted/hosted-agent.md)) is `packages/agents`.

*Who may ask.* A page of the product, in a tab of the app. The bridge is not
loaded in a frame, so a board's screen has none; the main process checks
again, at each message, that it comes from the main frame of such a page, on
the product's origin, and reads it by the contract's schema
(`src/agents/bridge.ts`).

*What is found.* An app opened from the Finder has none of the terminal's
`PATH`: the usual folders are looked in, then the apps that carry Codex, then,
once, the login shell's own `PATH` (`src/agents/find.ts`). Each program is
asked by its own command whether it is signed in and with what plan. Its
credentials are never read, and the address and the organization it prints
are dropped. Windows has none yet.

*What a page may start.* An agent the person agreed to, once for each, in a
window of the app that no page can answer. One draws at a time on a board; a
second request goes on with the program's own session.

*What was said* on each board is a file beside the agents' folder, found again
after a quit (`packages/agents/src/kept.ts`, the hosted runner's own). It goes
with the session, as everything a person had, or after 180 days without a word.

*What an agent may do* (`packages/agents/src/arguments.ts`): call the board's tools,
and read the hosts of the pages pasted. It has no file, no command, no other
connector but those turned on for the run, none of the person's settings, hooks or plugins, an empty folder
to work in and an environment without their secrets. One that shows a tool it
was not given is stopped at its first line. Three limits are the programs'
own:

- Claude Code allows a host, not a page, and reads a list of documentation
  sites of its own besides, once it may read any. With no page pasted it may
  read nothing.
- Codex searches the hosts pasted rather than opening the page.
- Codex always reads the person's `~/.codex/AGENTS.md`, which no setting
  turns off.

*The person's own tools* (`src/agents/tools.ts`,
[decision 0042](decisions/0042-a-person-s-own-tools-are-turned-on-one-at-a-time.md)):
the MCP servers of Claude Code's `.claude.json` that hold for every project, and
those `codex mcp list --json` prints. A page is told their names and whether they
want a sign-in. Those far away are asked by `/mcp`, which calls no model and
takes some seconds; those of the machine are started by a run alone. The run
gets the ones turned on: Claude Code by a file of its own, removed at its end,
Codex by its arguments, their keys in the environment. Codex keeps its image
tool shut: the picture would stay a file on the machine.

Both keep the conversation among the person's own sessions, as when they are
used by hand.

*How it reaches the board.* By the connector, with a link the app makes for
it: one for each agent and organization, "Claude Code on this Mac", on the
person's whole account, able to draw but neither to archive nor to invite. It
shows among their agents, where they may withdraw it; the next run makes
another. A remark given to the agent is handed to that link first, so that it
answers in the thread.

*Where the secrets are.* The words go by the program's standard input and the
link's secret by its environment: any program reads another's arguments. The
links, the keys and what was agreed to are in one file, encrypted by the
system's safe (`src/agents/vault.ts`). On a system with no safe, a key is
refused, and the rest is forgotten as the app quits. No page is ever told a
secret, and none goes to our servers but the links', which are theirs.

*A key.* The provider calls the connector itself, so the app sends one request
and reads what it streams (`src/agents/keys.ts`). The link's secret goes to
the provider with it. A developer's run on a local origin answers `offline`:
no provider reaches it.

*The end.* Stopping a run stops all the programs it started, and so does a
quit. A sign-out waits three seconds at most for the links to be withdrawn,
then the file goes. A session ended from elsewhere removes the file too, but
its links stay among the person's agents until they remove them.

## Links

`com.codhash.boardy://open?path=<path>` opens a page of the product in the app:
in the tab that shows it already, or a new one of the front window. The app
closed, it starts, finds its tabs again, then opens the page.

Any program can send one, so the app reads only what `desktopOpenAddress()`
writes (`packages/types/src/modules/auth/desktop-links.ts`), the whole address
compared: a path of 2,048 characters at most that resolves to itself, never
another origin. The sign-in, its authorisation and the API are refused
(`src/links.ts`).

A browser cannot tell that the machine has the app. It learns it as the person
signs the app in from it, and keeps it in its own storage (`desktop-app`,
`apps/web/src/stores/desktop-app.ts`), which a sign-out leaves. From then on a
board or a project opened there from elsewhere is handed to the app once, the
sign-in page included when it leads to one
(`apps/web/src/lib/desktop-hand-off.ts`). A reload, a step back, a page reached
from the product itself, a phone, a frame and a public link stay in the
browser, and so does a page already in the app, which Electron's name in its
user agent tells apart.

`/open/<board>`, and `/open/<board>/play`, is a page in https made to be given
where an app's own scheme opens nothing, a conversation with an agent: on a Mac
it hands the board to the app with no press, else, or when no app answers in
four seconds, it shows the board in the same tab (`components/open-in-app.tsx`).

A tab that called the app closes once the app surely has the page
(`lib/app-opening.ts`), where the browser lets it: opened from elsewhere, one
page in its history. No browser says that an app opened, and its own question,
"Open Boardy?", takes the focus as the app does: only the question answered
then the focus gone at once, or the window covered after it was left, is taken
for the app. Left with neither, the tab says that it can be closed.

A bar says that the page was handed over. The page stays beneath until then. The bar turns this off for good; the account's
preferences turn it on again.

## Notifications

The shell asks for the unread notifications each minute, and shows those
that came since its first look, three at most at once; the badge counts
them. None shows while a window has the focus, where the bell already tells
it. A click marks it read and opens its page in a tab, in the organization
it is about, the other tabs left on theirs. Asking never prolongs the session. A browser's
push does not reach the app, whose pages may not ask for it.

## Packages

`bun run package mac`, on a Mac, makes a disk image and an archive for each
of its two processors; `bun run package win`, on Windows, or on a Mac when it is
not signed, an installer for each of Windows' two. They land in
`apps/desktop/packaging/dist`, and go nowhere. The version is the one of
`apps/desktop/package.json`, raised by hand for each release. The `desktop`
workflow makes both, and puts them online when asked to
(`launch.md`).

A package is signed when every key of its system is in the environment, and
only then. They are read from there alone, never from a file of the
repository:

| System | What signs it |
|---|---|
| Mac | An Apple Developer ID certificate: `CSC_LINK`, `CSC_KEY_PASSWORD`. The notary's key: `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` |
| Windows | Microsoft's Artifact Signing, through an application allowed to sign with it: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`. The account, the certificate's profile and its whole subject, in `win.azureSignOptions` of `electron-builder.json` |

- *With none*, the build works and says it: `unsigned` in each file's name,
  in the last lines printed, and in the app's own menu. The system warns
  whoever opens one, and it never updates itself: it is for trying the app,
  not for giving it.
- *With some of them*, it stops: a Mac's app signed but not notarised is
  refused by the system all the same.
- *With all*, a signature that fails stops the build
  (`forceCodeSigning`), and what the packages say of it is read back.

Microsoft keeps the key, and renews the certificate every few days under one
subject: the firm's name and its address. The build reads that subject back
from the installer and stops, saying the line to write, when
`publisherName` is another: an app that knows one alone refuses the other for
good.

A package holds the licences of what it is built with, `dist/licences.txt`,
as the web app's build writes `/licences.txt`, which the legal notice links:
the build stops on a package whose licence would bind the product's own code
(`packages/tooling/notices.ts`). The packager adds Electron's and Chromium's.

The packager has its own folder and lockfile, `apps/desktop/packaging`: it
is fetched by the first package, not by `bun install`, and audited each time.
The icon is one drawing, `resources/icon.svg`, on macOS's grid; Windows' is
the same without its margin.

## Updates

A signed app looks for its next version as it starts, then every four hours,
at the product's own address (`publish` in `electron-builder.json`). It
fetches it while the person works and says so once. It is put in place as
they quit, or at once by "Restart to Update", in the menu and the palette: a
page holding unsaved changes is asked first, as for any quit.

An update runs on the person's machine with all their rights, so what the
address answers is never trusted by itself:

- *On a Mac*, the system takes only an app signed as the one it replaces, of
  no older version (`ElectronSquirrelPreventDowngrades`).
- *On Windows*, the app reads the installer's signature itself
  (`src/signature.ts`), and takes it only from the publisher it was built
  with, whole subject compared, for a version above its own. That version is
  the one under the signature, not the feed's word: an old installer, signed
  too, would bring its faults back. The updater's own reader is not used: it
  takes a file it could not read, and writes the feed's words in a command.
- *An administrator's rights* are never asked for: the app installs for one
  person, and the packages leave out the program that would raise them.
- *An unsigned app* looks for none, since it could not tell a forged one: its
  file of updates is not written, and it says so in its menu
  (`src/release.ts`).

An update refused is not kept on Windows. On a Mac its file stays in the
app's cache, never put in place, until the next one. An installer that waits
is not read again before it starts: a program that could change it there
already runs with the person's rights, which is all it would gain.

A look tells the product's address nothing of the machine: the number that
the updater would send of it is replaced by a word, the same for all.

## The download page

`/download` offers each system's packages, the
visitor's own first. `DESKTOP_RELEASE`
(`apps/web/src/config/desktop-release.ts`) holds the version of each; a system
with none is said to come later, and leads to the board in the browser.

An app and the page only know `/desktop-app/` of the product's address, which
leads to the release that holds each file (`DESKTOP_REDIRECTS`): `latest*.yml`
to the last one, a package to the one of its version, so that an app reads the
file of its own version too, and fetches the difference alone. The releases are
those of a public repository that holds nothing else, `boardy-app`; they move
elsewhere by that one constant, and no installed app knows it.

To publish a version: raise it, run the `desktop` workflow with `publish`, then
write it in `DESKTOP_RELEASE`: the page follows at the next deployment. The landing leads to it by a link of
its own.

## Tests

`bun run test` in `apps/desktop` reads the decisions, each a file of plain
values: `guards.ts`, `links.ts`, `sign-in.ts`, `tabs.ts`, `state.ts`, `news.ts`,
`release.ts`, `signature.ts`, and those of `agents/`, read against lines that
the two programs wrote. `bun run test:journey` starts the app against a
stand-in of the site: the sign-in, its refusal and its link opened by a second
start, a link to a page, a site that does not answer, a page's limits, the tabs, the palette, the
windows found again after a quit, what the disk keeps, read file by file, what
a page gets of a file dropped on it, the agents of the machine, played by two
scripts (`BOARDY_DESKTOP_AGENTS`, the one folder then looked in), and
Windows' updates, on Linux, with a
stand-in of what reads a signature: one signed by the publisher, by another,
older than the feed says, or that nothing can read. A Mac's are the system's to
check, on a signed app. It shows no window and takes no focus, nor a place in
the Dock (`BOARDY_DESKTOP_QUIET`); it is no part of `bun run check`, which
fetches no Electron. What needs a window shown runs on Linux alone, where
Chromium draws one that no screen shows. On Linux it runs as an ordinary user,
since Chromium's sandbox refuses root.

The `desktop` workflow runs these journeys before it makes any package, so a
version whose journeys fail reaches no one. The build server's suites
(`tests.yml`) leave them out: its steps have no right to Chromium's sandbox, and
the app never starts without it (`hardening.ts`).

## Measures

`bun run measure`, beside a preview that runs with its demo people
(`bun run preview --fresh --seed`), starts the app on it and prints what it
costs, each figure the middle of five or more:

| What | Target |
|---|---|
| Start, to the tabs and to the page's first paint | 1.5 s |
| A tab changed, to its second frame | 100 ms |
| A board of 460 screens seen before, until it is drawn | 1 s |
| Memory of every process, that board and the home open | 1.5 GB |

It shows the app's window, but on Linux, and is no test: a figure over its
target is printed, and refuses nothing. It says so when no graphics card
draws, as on a server: a board's opening then measures the processor.
