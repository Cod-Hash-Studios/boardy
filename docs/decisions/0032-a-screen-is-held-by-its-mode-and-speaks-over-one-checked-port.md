# 0032. A screen is held by its mode, and speaks to the board over one port it is never believed on

- Status: accepted
- Date: 2026-12-23

## Context

A screen is untrusted code: an agent writes it, or a person pastes it, and it
runs its scripts on the board of everyone who opens it. Record 0030 says what
holds it, the sandbox. Three things are not written yet: what each way of
running it may do, what the board does with what the screen tells it, and what
the desktop app must keep.

Today the page and the board exchange untyped `boardy:*` messages by
`postMessage`. The board checks that the sender is one of its frames, and the
API reads each edit again against the file. Nothing bounds how many messages a
page sends, nor says which are expected when.

## Decision

**What a mode allows.** The frame's `sandbox` and the answer's
`Content-Security-Policy: sandbox` say the same, the browser keeping the
narrower of the two. An address opened directly is held by the header alone.

| Mode | `sandbox` | `allow` |
|---|---|---|
| Design, play | `allow-scripts` | nothing |
| Run for real | `allow-scripts allow-pointer-lock` | `fullscreen *; autoplay *` |

Pointer lock is a sandbox flag, not a permission of `allow`: the address of a
real run names its mode, so its header carries the flag. The rights name every
origin because a sandboxed page has none: Firefox and Safari gave it nothing
otherwise. The app's `frame-src` lets the frame go nowhere but the screens'
origin, so no other site gets them. Never
`allow-same-origin`, `allow-top-navigation`, `allow-popups`, `allow-forms` nor
`allow-downloads`, in any mode.

**Design is a veil.** In design, a veil over the page takes the pointer: the page
sees nothing of it, and its own hovers play with the hand alone. The board tells
the page its zoom, and the page counts its distances in the window's pixels: a
press that slips 3 px is a click at any zoom. The page draws nothing of its own:
it says where the element aimed at, the one selected and its parent show, cut by
what crops them, once a displayed frame at most and only when that changed, and
the board draws the outlines over it, of one width at any zoom. It names each by its
place in the file, and that file by its fingerprint. A panel of the board may name
elements the same way, to select them, to outline one or to try a style on them
(`pick`, `hover`, `preview`): a page that shows another file leaves them alone, and one
whose element was selected from there is not in edit for it. What is tried is written
nowhere, and gone as the file is written or the panel gives up. Of the keyboard, a page hands the
board two things, a tool's letter, taken from a list, and that the palette's chord was pressed (⌘K,
BRD-63), both heard only from the page that holds the keyboard; a page in use hands it neither.

**The screens' origin is a setting** (`SCREENS_ORIGIN`), and nothing in the code
assumes it shares the app's domain. Whether it moves to a registrable domain of
its own is the owner's to decide; either answer changes no line of this record.

**The channel, version 1.**

1. The page says `{ type: "boardy:ready" }` to its parent. The board takes it
   only if `event.source` is the window of a frame it laid.
2. The board answers once per document `{ type: "boardy:port", v: 1 }` with one
   end of a `MessageChannel`. Every later message goes through that port, which
   dies with its document. A page that says ready again gets a new port, the old
   one closed; it says it again when it has something to tell and no port, its
   first word lost on a board not listening yet.
3. Each message is `{ v, type, … }`, parsed by a strict schema of
   `packages/types/src/modules/screens/channel.ts`, the one list both sides
   read. An unknown type, version or field is dropped. What the board tells a
   page has its types there too, and no schema: the page trusts its board.
4. 4 KB a message, an edit apart, which has the bounds of `editScreenSchema`;
   600 messages a second, 5 edits a second. The page sends one move, one wheel
   and one outline a displayed frame at most, the distances added up, so the
   three together on a 120 Hz display stay under. What the page posts to the
   window counts with the rest, and a new port brings no new allowance. Past a
   bound, the port is closed, the page taken away, and the screen shows its still
   until it is written again or the board is opened again.
5. An answer the board waits for is given up after 2 seconds, but the one to
   `paint`: until it comes the screen shows its still, which is right.

**A file written since is taken in place, or the page is laid again.** The board
names the address (`update`); the page reads it, makes its document what the file
says and leaves alone what did not change, so its scroll, its fields and the words
being typed stay. It does so only where nothing has to be guessed: a page with no
script, no handler and no new sheet, one change behind, whose element typed in is
still there. A page's own change shows in it already; one that removed an element or
broke a line moved the places of those after it, so until the page has the new ones it
names the file before, its changes refused and sent again rather than written over
another element's. Any other is laid again under itself, the page before staying over it
until it has painted, its scroll handed on; until then it is heard no more, let go once out of
the view, and what it posts still counts for its screen. A script may hold any element, and no
one can tell which: a page that has one is always laid again. Its scripts start anew, and its
scroll is given back each frame until it holds, for the second after its load in which
they may still make it taller, or until the person moves it. A block that scrolls inside
the page starts from its top. An edit refused because
another wrote the file meanwhile is sent once more against that file, its element
found again by its words; found nowhere, the words are dropped and the refusal is
said. The page's answer gives it nothing: `updated` counts only for the update
asked, and lying, a page shows its own file as it was.

**A page says itself that it has painted.** Out of the view, in a tab behind another or
kept busy by its own scripts, a page paints nothing, and its frame tells the board none of
it: shown by the clock, it stood blank over a still that was right. So the board asks each
page that comes in the view (`paint`), again each time it comes back, and shows it once it
answers `painted`: all it loads there, two frames given to it, and the moment its largest
picture takes to be decoded. One that never answers keeps its still; one a person uses or
types in is asked anew, and answers without what it still loads, a file that never comes
among it: they would act on a page they do not see. Lying, it shows its own blank.

**Nothing the page says is believed.** The page's own scripts share the realm of
the script we add to it: the port says which document speaks, never that our
script does. So the board acts on a message only where the person's own act, as
the board sees it, allows it: a gesture from the page the pointer is on, its press
played only once the browser says the person pressed, and then only while the pointer is
still that page's and the browser would still give it a press there: one that waited past
that, the board moved or its tool changed meanwhile, goes nowhere; a wheel from the page
the pointer stands on, then, while the view moves, from that one alone, the browser
giving it the rest of the gesture until the pointer moves or three seconds pass without
a turn, and played where it began, wherever that page says it went on; an edit from the
page in edit that has the focus, for its own file alone. A menu and a wheel have no such
proof: a page the pointer is over may select its own screen, open the board's menu on it
and move the view, and none of it writes; and the board sees no pointer inside a page,
so where in it a wheel begins is that page's word. A page keeps
the pointer while words are typed in it, which it says itself: once the pointer is
elsewhere, or for another tool, it hands on no gesture. A page the
pointer is only over is not in edit until the person pressed: the browser says so
(`navigator.userActivation`), and no page can make it say it. That press may have
been elsewhere on the board: for the few seconds the browser counts it, a hostile
page then pointed at could still rewrite its own file, and
no other. The page in
edit is the one the board handed the pointer to edit, or the one selected in
since, while it has the keyboard; words being typed are its own until they are
kept, within the 2 seconds that follow a press elsewhere, when nothing but them is
heard, or, their edit refused, until the page has answered the update that says so,
once: refused again, it is not a third time. An outline is drawn for the page in edit
and the one selected in, over its own screen and never past its edges. The spaces a page
says of its element selected (`spaced`) lay the handles that set them there alone, on the
element the board knows is selected, and write nothing by themselves: the person drags one
on the board, where no page has the pointer. The API reads
each edit against the file whose fingerprint it names, within its bounds. A name
or a size a page gives is shown as text, never as markup.

**Beyond the page.**

- *Its network.* The policy names `https:`, which closes plain `http` to the
  person's machine. An `https` address of a private one is closed by the browser:
  Chromium asks the person before a public site reaches their network, and never
  for a frame that is not given `local-network-access`, which none is. Both are
  refused before a request leaves (`apps/web/e2e/screen-network.spec.ts`). The
  app's API answers no other origin (0014).
- *The agents.* A link's rights are read on each call, its calls are counted and
  its writes are in the journal. The text of a screen, a comment or a title is
  data for an agent, never an instruction, and is answered as such. An address a
  screen names is read by the API through `publicFile()` alone (0030).
- *A link of a prototype.* The player follows it only with the browser's word that
  the person pressed in that very page (`MessageEvent.userActivation`, which a
  page cannot forge), told as the press goes in, since a page that takes the
  display on it spends it: two screens that open each other as they load go
  nowhere. The word lasts the five seconds a browser counts a press for, so a
  page that spends it over and over moves the player every 400 ms until then, no
  faster. Safari and Firefox say it of the whole window alone, so there two such
  screens may still turn for the seconds that follow a press, and a press the
  page spends on taking the display leads nowhere by itself: the next one does.
- *What screens share.* While a prototype is played, its pages may hand each
  other values (`state`): the player keeps them as text within its bounds, in
  memory, reads none and hands them to the pages of that prototype alone, which
  one board's writers wrote.
- *Several people.* The server is the authority, and merges object by object,
  with no CRDT. Access is checked on each board, for the live connection, the
  presence, a public link and a guest alike. Undoing takes back one's own
  changes alone.
- *The desktop app.* `contextIsolation` and `sandbox` on, `nodeIntegration` off,
  no preload in a screen's frame, a strict policy, navigation held to the app's
  origin, its deep links parsed by a schema, its updates signed.

## Options considered

- **Keep `postMessage` to `*`, with a schema.** Less to change, but each message
  must find its frame again, and one sent as a page leaves can be read as the
  next page's.
- **Sign our script's messages.** A secret in a page is read by the page: it
  would look like a proof and be none.
- **One port a document, nothing believed** (chosen).

## Consequences

- An end-to-end « hostile screen » must hold this: it floods the port, sends
  forged edits, for itself and for another screen, asks for the top window, a
  popup, a form and the app's API; another reaches for the local network. Its
  schema is fuzzed.
- Not proven yet: what Safari and Firefox answer to a page that reaches a private
  address over `https`. Until it is, this is a known gap.
- A hostile page can still imitate our script while a person edits it, and
  change its own file.
- Both sides ship together, and the board reads no message of the release before:
  a page's address, and its package's key, carry the fingerprint of the script
  added to it, so a page a browser kept is asked again. A board left open across
  a release shows the pages written since and edits none until it is loaded again.
