---
status: building
prefix: PRO
cells:
  "BOARD · Prototype · Main":
    scenarios: [PRO-01, PRO-02, PRO-03, PRO-04, PRO-05, PRO-06, PRO-07, PRO-08, PRO-09, PRO-10, PRO-11, PRO-12, PRO-13, PRO-14, PRO-15, PRO-16, PRO-17, PRO-18, PRO-19, PRO-20, PRO-21, PRO-22, PRO-23, PRO-24, PRO-25, PRO-26, PRO-27, PRO-28, PRO-29]
---

# The prototype

## Intent

A board's screens played full size, going from one to the next as a person
would, so a client tries the product before it exists.

## Who may

Whoever may `view` the board, guests included; and, while the board's public
link is on (BRD-41), anyone who holds it. A published prototype is played by
anyone who holds its address (BRD-71).

## Rules and scenarios

- **PRO-01** Given a board, when they play it, then the
  selected screen, else the one its page starts at (PRO-12), fills the window
  on a ground light or
  dark as the rest of the interface, lit by the screen's own colours.
- **PRO-02** Given a link in the screen's HTML to another screen, when they
  click it, then that screen shows. It takes their press in that very screen: one
  whose script presses its own link leads nowhere, or two of them would turn
  for ever.
- **PRO-03** Given the arrows, then they go to the previous and the next
  screen of the journey, then to the next journey (PRO-22), whatever the links.
- **PRO-04** Given a screen, then it shows whole in the room there is, in a
  window as wide as it was drawn: a phone's keeps its shape, 932 pixels tall at
  most; a computer's is as tall as the room lets it be, 1,000 at most. A longer
  page scrolls in that window. On a phone, neither bar hides what it lays at its
  head or its foot.
- **PRO-05** Given "Comment", then the remarks on that screen open over it
  (PRO-28), or on a phone the board does, on that screen; a person who may only
  look has no "Comment".
- **PRO-06** Given "Leave", then the board opens again where it was.

- **PRO-07** Given "Full screen", then the screen takes the whole window, as
  a site in its own tab: it scrolls itself, and what it lays by the window's
  height or by its scroll behaves as once online. One drawn for a phone or a
  tablet, in a wider window, keeps the size it was drawn at, in the middle: its
  page would stand at the left edge, or be stretched. It may take the pointer, fill
  the display and start its sound, and nothing more
  (`docs/decisions/0032-a-screen-is-held-by-its-mode-and-speaks-over-one-checked-port.md`).
  The controls fold to one button as they go into the page; "Leave
  full screen" ends it. The address says it (`?as=window`).

- **PRO-08** Given the list of sizes, when they choose a phone, the tablet or
  the computer, then the screen runs as in PRO-07 with that device's display for
  window, drawn whole however small the room; "On its side" turns a phone
  or the tablet. The address says it (`?as=iphone-16&turned=1`).
- **PRO-09** Given "Copy the link", then the address copied opens the same
  screen, shown the same way, for the people who have access to the board: it
  names the screen shown even where the player's own address left it out. From
  a board's public link, "Play" plays it for anyone, at an address of that
  link: it shows what the link already shows, has no "Comment", and opens
  nothing once the link is taken back.

- **PRO-10** Given "Side by side", then the same screen shows in a phone, the
  tablet and the computer at once, at one scale, each laid for its own window;
  a link followed in one opens the next screen in the three. On a phone they
  stand one under the other. They are held as in the prototype, not run: none
  takes the pointer or starts its sound.

- **PRO-11** Given "Map of links", then the page's screens show as their links
  lead: from the start, each a step to the right of the first screen that opens
  it, with an arrow for each link, one line with two heads where each opens the
  other. What the start does not reach begins below; a screen with no link is
  set apart. The links are read in the screens' files and in the parts they
  show, never drawn by hand; one a script makes is not seen. A card under the
  pointer or the focus stands its arrows out, and opens its screen, shown as
  before. A screen whose link leads to one the board does not hold is marked,
  for who may edit (BRD-66). The address says it (`?map=1`), a public link's too.
  It opens on the screen being played; on a page of more than sixty, on that
  screen's journey (PRO-22) alone, another or the whole page a choice away.
- **PRO-12** Given a person who may edit, when they choose "Start here" on
  a card of the map, then the prototype starts at that screen for everyone who
  opens it without naming one, in the place of the start before it: one a page
  at most, the page's first until one is chosen. A screen moved to another page
  starts nothing there; an agent chooses it with `move`.
- **PRO-13** Given a screen where something goes on moving (an animation that
  never ends, a carousel, a canvas), when its card on the map is under the
  pointer or the focus, then what moves plays over its picture, a silent loop.
  An entrance played once is no loop, and a person who asked for less motion
  sees the picture alone. The loop is recorded after each drawing, of the
  screen's first window, within `SCREEN_LIMITS.clip`: 3 to 6 seconds, 1280
  pixels on its longest side, 1.5 MB, for 60 screens of a board at most, those in
  its archives included. Past one of these, a screen keeps its picture and has no
  loop, never one cut short; so does one that rests more than 5 seconds between
  two changes, or whose page does not answer.

- **PRO-14** Given a link that says how its screen comes
  (`data-cb-transition`), when they press it, then that screen fades in
  (`fade`), is pushed in from the right (`push`), or comes back from under the
  one shown (`back`), inside the window or the device it is played in, in the
  three at once side by side. With no such word, on a phone, it is pushed in and
  comes back by the way back; on a computer, from a bar of the page (`nav`), with
  `none` and by the arrows, it shows at once. Either way the screen before stays until the next one has its page, 2
  seconds at most: nothing is blank between two. A person who asked for less
  motion sees a crossfade.
- **PRO-15** Given a link that lays its screen over its own (`data-cb-over`),
  when they press it, then that screen comes over the one shown, on a veil: in
  the middle at its own size (`center`), on the foot at the whole width
  (`bottom`), or along an edge at the whole height (`left`, `right`). One at a
  time: a link of it that lays another takes its place. It goes by the veil, by
  Escape, by what its page marks `data-cb-close`, or by a link to the screen
  under it; any other link of it leads there. The page under it is out of
  reach, and heard no more, while it lasts: the keyboard, if it was there, goes
  into the one laid over and back as it leaves. The address says it
  (`?over=<screen>&side=bottom`), and "Comment" is on it.
- **PRO-16** Given a screen that shares a value (`boardy.state.set("cart",
  …)`), when another screen of the prototype is opened, laid over it or played
  beside it, then that one reads the same value, and is told each time it
  changes. It holds while the player stays open, on any of its views, and is
  this person's alone: loaded again, or opened by another, the prototype starts
  afresh. The board bounds it, whatever a page says: 32 values, 3,500
  characters in all (`CHANNEL_LIMITS`); past them a value is refused, never
  cut, and the ones before stay.
- **PRO-17** Given a screen drawn as a picture of an app, when it is played, then
  it behaves as one where its page says nothing: a bar of tabs laid at the foot
  of a long page stays at the window's foot (`data-cb-pin="none"` leaves it), a
  button gives under the press, a phone's page and its carousels are dragged with
  a mouse and go on by themselves, a form checks its fields and its `action`
  opens that screen. A press that does nothing lights what leads somewhere for a
  moment. On the board and in an export, none of it is there.
- **PRO-18** Given a screen on show, then the one before it is kept as it was
  left, its scroll and what was typed in it, and the four screens its links lead
  to are loaded ahead: a press shows the next at once. A page loaded ahead starts
  its entrance and its sound as it is shown, and changes nothing the screens
  share before. The browser's way back leads to the screen before.
- **PRO-19** Given "Mobile" or "Computer", then the screen shows in that
  device; when the page holds the same screen drawn for it, by its file's name
  (`orders.html`, `orders-mobile.html`, `orders-390.html`), then that one takes
  its place, and a link leads to the one drawn for what it is played on. One
  drawn for the other alone says so under it, and a computer's shows whole in
  the phone, smaller, as in a phone's browser.
- **PRO-20** Given the list of screens, open beside the one shown, then each is a
  press away, with its picture, by journey (PRO-22), or found by its name, accents
  or not. In full screen and on a phone it comes over the page. It is left as the
  person left it.
- **PRO-21** Given a published prototype's address (BRD-70), then its screens
  play from the first one chosen, on the format chosen: a phone, a computer, or
  the one of the person's own device. It has no way back to a board, no
  "Comment", and a link to a screen it does not show leads nowhere.
- **PRO-22** Given a page whose screens are arranged in sections, then each
  section that holds screens is a path of the prototype, named as the section,
  with the name of what holds it; its screens go in the board's order, and the
  paths as the sections lie, top to bottom then left to right. The screens laid
  on the page itself make a first path with no name.
- **PRO-23** Given a screen whose file holds several states
  (`data-cb-when="empty"`), then the board shows it as it is laid, and the player
  lists them under it. A link opens a screen in one of them (`orders.html#empty`),
  or changes the page's own (`#empty`, `#base`), with nothing loaded again. The
  address says it (`?when=empty`). A state the screen does not hold is the one it
  is laid in.
- **PRO-24** Given anyone who plays a prototype, then those on its board see that they do, and
  which screen (BRD-73): a member by name, a visitor as one.
- **PRO-25** Given a prototype's address that says nothing of how to show it, a board's, its public
  link's or a published one's alike, then it suits what opens it: on a phone, however it is held,
  each screen has the whole window, beginning by the one drawn for a phone; on a computer, a phone's
  screen shows in its phone (PRO-08) and a computer's in the whole window (PRO-07). An address that
  names a phone's display opens whole on a phone too. So one address is given for all, with no `as`;
  the player writes one in its own only once the person chose another view. A computer's screen
  opened from among the player's tools, or whose whole window is left, stays among them.
- **PRO-26** Given a board, when they choose "Play", then a panel grows from it with every
  prototype of the page open, a journey each (PRO-22), by the picture of the screen it begins at:
  its name, who plays it now (BRD-73), else its open comments, else how many screens it has. The one
  "Play" opens comes first, large and chosen from the start, and says why: the screen selected is in
  it, or the prototype starts there, as an agent or a person chose (PRO-12). The others stand in two
  rows beside it, then under as one scrolls. A page drawn for a computer and for a hand offers one or
  the other, and each journey once: a hand's screen goes with the journey of the one it is the twin
  of (PRO-19), wherever the page keeps it, and those with no twin stay a journey of their own. A press
  chooses another, the next plays it; "Beside the board" (PRO-27), "Full screen" and "Copy the link"
  act on the one chosen. A page of one journey opens the same panel. ⇧Space plays at once, with
  nothing to choose. On a phone it is a sheet.
- **PRO-27** Given a window 1024 pixels wide or more, when they play a prototype beside its board,
  then it plays at the right in a pane of glass, the board going on behind, and the board stays,
  worked on as before: what it shows is fitted in the width left. Each screen it opens is marked on
  the board in the person's colour, and the view goes to it as it goes to what an agent writes
  (BRD-74): any gesture stops it, it stays where it is for 8 seconds after a hand on the board, and it
  jumps for who asked for less movement. A screen pressed on the board shows in it. It is wider for a
  computer's screen than for a hand's; its edge sets the width of each, by the pointer or the arrows,
  kept on that computer; the board keeps 580 pixels. It names its journey and changes it, among those
  drawn for what it plays on, turns from a computer to a phone (PRO-19), goes to the whole window
  (PRO-07) and closes, the board on the last screen played. The address says it (`?beside=1`), as it
  says the rest; opened in a narrower window, it is the player alone. It is what "Play" does first
  where there is room.
- **PRO-28** Given a board's prototype and who may comment, when they choose "Comment" or press C,
  then the remarks on the screen played show, each a point on its page and a bubble beside the device,
  linked to it, or under it where there is no room; a press on the page writes one there (CMT-16)
  and the page scrolls under it. One out of the window is counted, a press away. The last three
  resolved are still there, with the version their screen last changed in between the remark and its
  end, when the history keeps one (HIS-09); else "Done", and nothing more. "Comment" again or Escape
  gives the page back its presses. Neither a public link's player nor a published one's has any of it
  (PRO-09, PRO-21).
- **PRO-29** Given "Versions", then a film under the device shows the screen through the last five
  versions that changed it or were given a name, and as it is now; beside the board, a menu names
  them. One chosen is played as it was (HIS-09), its links going on in that version, with the remarks
  that were open then, to be read alone. The address says it (`?version=`).

## Refusals

None beyond the board's own access.

## Out of scope

- Hotspots and arrows drawn by hand: the screens' own links are the
  prototype.
- The arrows on the board itself: the map draws them, in the player.
- The pages' own `@view-transition` between two screens: a browser plays it
  between pages of one origin, and each screen has its own, since no other
  screen may read it (0032).

## What WebGL allows a screen

Measured in Chromium 159 on a computer, on 23 December 2026; a phone's bound was
not. The agents' guide says it as advice (`apps/api/src/mcp/guide.ts`,
"motion").

- **Sixteen scenes at once**, every frame of the board counted together: at the
  seventeenth the browser takes the oldest's away, and gives it back only once
  its page is loaded again. The board keeps some 33 pages (`LIVE_TUNING.max`), so
  a board of more than sixteen 3D screens shows some of them blank up close.
- **No worker**: the policy names none (`screenPolicy()`), so the Draco and KTX2
  decoders, which need one, do not run. WebAssembly runs, so meshopt does.
- **No graphics card where the pictures and the loops are drawn**: Chromium's
  software renderer draws them, slowly. A model is waited for five seconds.
- **No WebGPU there**, nor a headset, a camera or a motion sensor anywhere:
  0032 gives a frame none.
- A model is an asset of the project, `assets/<name>.glb`, 10 MB at most. Its
  textures are read back from its own bytes, which the policy allows (`blob:`).

A section moved by its scroll and a scene with its model are held, by
`apps/web/e2e/play-real.spec.ts`, to what the same file shows in a tab, pixel for
pixel, but for an edge that falls at a fraction of a pixel, which Chrome smooths
otherwise in any frame.

## Built so far

`GET /api/v1/boards/{id}/play` answers a page's screens in the board's order
(PRO-01). PRO-02 to PRO-06 are the player's, on screen
(`apps/web/e2e/screens.spec.ts`, `play.spec.ts`).

The run for real (PRO-07): its frame's address says `run=1`, and the
screens' origin answers it with the run's sandbox
(`apps/api/src/modules/screens/origin.ts`). The devices (PRO-08) are
`DEVICES` of `play-view.ts`: a display's size, no touch and no pixel density,
which a frame cannot be given. The public player (PRO-09) reads
`GET /api/v1/public/board`, as the public board does: no route of its own.

The map (PRO-11) and the start (PRO-12) are `PrototypeDTO`, beside the screens
of both reads. A file's links are kept with what it loads (`Loads`,
`apps/api/src/modules/screens/html.ts`), so a page's map reads no file; the
daily cleanup reads the files written before links were kept. The start is a
screen's own column, changed by `PATCH /api/v1/screens/{id}`. The map's places
are `pathsOf()` of `play-paths.ts`, computed, never measured.

The loops (PRO-13) are recorded by the worker, one at a time
(`screens.record-clip`), in a browser of its own: it plays the
page, then encodes what it showed as a VP9 WebM
(`apps/api/src/integrations/headless-browser/clip.ts`), the whole first window
made smaller, never a corner of it: a screencast answers at the page's own size
unless it is given one. A drawing has its own or none (`screen.clip_at`), so a
loop is never shown over another drawing; the daily cleanup asks for those of
the drawings made before loops were recorded, and for those once cut.
What is read of the page is read in a world of its own, which the page's scripts
cannot reach. A page that does not answer is cut after 25 seconds and not tried
again; a browser too busy to give the page its frames is, never taken for a page
at rest. An organization's loops wait behind one another, so one that sends many
delays no other. All of them wait while a screen, a preview, a section or an
export is drawn or due: a recording beside a drawing slows it, and sees no frame
of its own. A page where nothing can go on moving is left as soon as it is open.

The transitions (PRO-14) are the browser's View Transitions, by React's
`<ViewTransition>`: the player takes the picture of its own window, both frames
in it, so no page has to help (`play-window.tsx`, its motion in `globals.css`).
The words of a link travel in its `open` message, read against `SCREEN_TRANSITIONS`
and `SCREEN_SIDES`: one of neither is no word. The player moves its address
alone, with no word to the server.

What the screens share (PRO-16) is kept in the player's memory (`play-state.ts`)
as text it never reads, and goes to each page by its own port, the whole of it
once a displayed frame at most. A page keeps what it changed since the last word
the player says it holds, so two pages side by side end with the same values.
Nothing is written on the server, and on the board itself, where nothing is
played, each screen has its own.

What gives a drawn page the behaviours of an app (PRO-17) is one script and one
sheet, served in the player alone (`?play=1`,
`apps/api/src/modules/screens/play-script.ts`): the board, the pictures and the
exports never hold it. Its rules weigh nothing (`:where`), so what a screen says
of its own buttons wins, and a bar it pins is found by its shape: a `nav` across
the window, at the very end of a page longer than it. The screens kept and loaded
ahead (PRO-18) are frames of `play-window.tsx`, chosen by `play-trail.ts`; each
is told when its turn comes (`enter`). A screen drawn twice (PRO-19) is found by
`twinOf()` (`play-journeys.ts`), by its file's name less a word of format
(`-mobile`, `-desktop`, `-390`), and by its width.

The states (PRO-23) stay in the screen's one file: what an element says
(`data-cb-when`) is kept with what the file loads, so the list reads no file, and
one rule hides the elements of the other states
(`apps/api/src/modules/screens/states.ts`), laid before the page paints. An
agent's `look` shows a screen as the board does, its base: its other states are
seen in the player alone.

The published prototypes (PRO-21) are read by `GET /api/v1/public/prototype`,
which answers the screens, the links and the paths of the section published
alone (`apps/api/src/modules/boards/publications.ts`), at `/p/<token>` on the
web (`published-play.tsx`). The paths (PRO-22) are `flowsOf()`
(`apps/api/src/modules/boards/flows.ts`, `flows.test.ts` beside its unit tests),
in the three reads that play a page.

A published prototype's screens are served under a token of its own
(`publicationToken()`, `apps/api/src/modules/screens/addresses.ts`), never its
board's: the origin reads what it shows now, ten seconds at most after a change,
and answers nothing else of the board.

## Open questions

None.
