---
status: building
prefix: BRD
cells:
  "BOARD · Editor · Main":
    scenarios: [BRD-01, BRD-02, BRD-03, BRD-04, BRD-05, BRD-06, BRD-07, BRD-08, BRD-09, BRD-10, BRD-21, BRD-22, BRD-23, BRD-24, BRD-25, BRD-26, BRD-27, BRD-28, BRD-29, BRD-30, BRD-31, BRD-32, BRD-33, BRD-34, BRD-35, BRD-36, BRD-37, BRD-38, BRD-39, BRD-40, BRD-41, BRD-42, BRD-43, BRD-44, BRD-45, BRD-49, BRD-46, BRD-47, BRD-48, BRD-50, BRD-51, BRD-52, BRD-53, BRD-54, BRD-55, BRD-56, BRD-57, BRD-58, BRD-59, BRD-60, BRD-61, BRD-62, BRD-63, BRD-65, BRD-66, BRD-67, BRD-68, BRD-69, BRD-70, BRD-71, BRD-72, BRD-73, BRD-74, BRD-75, BRD-76, BRD-77, BRD-78]
---

# The board

## Intent

The place the screens live: arranged by hand into zones and sections, at
the size of a real project (500 screens, 660 sections), as fluid as Figma;
on a phone, looked at, commented and played.

## Who may

Whoever may `edit` arranges; whoever may `comment` comments; whoever may
`view` looks and plays (Access). A screen's content is
written by an agent alone (Screens).

## Rules and scenarios

- **BRD-01** Given a new board, when it opens, then its first page is
  empty and says how to fill it: link an agent, or draw a zone.
- **BRD-02** Given the page tabs, when they add, rename or move a page,
  then every person on the board sees it.
- **BRD-03** Given the Section tool, the one tool that draws a container, when they draw a
  section on the page, a section in it, and sections inside sections down to four levels, then
  each holds what is dropped in it. A container takes the kind of its place: on the page itself it
  is the tinted ground with its title pill (stored as a zone, at the first level), inside another
  it is a framed section; dropped into another it becomes its section, dragged out onto the page
  it becomes the ground, and one drawn around others lying on the page takes them in. A fifth
  level is refused. An agent may still write a section on the page itself, which stays one.
- **BRD-04** Given a zone or a section moved, then everything it holds moves
  with it; a screen or a drawing moved into a section belongs to it, and
  goes where it goes: moved, archived, brought back, copied, purged, and
  pushed down when a screen above grows. Held at any level, a drawing has none
  of its own. A drawing held by nothing stays when a section moves under it by
  hand; one moved by an agent's `arrange` takes those lying entirely inside it
  as the page stood before the batch. With the batch's `drawings`, a drawing
  the batch places itself, held or not, goes where the batch says alone. A
  holder on another page or board is passed over (`other_page`), one of
  another organization too (`gone`); a drawing holds nothing
  (`NODE_PARENT_INVALID`), and a section dropped into what it holds is passed
  over (`cycle`). A drawing goes in the section it is dropped
  on, by its middle, a line once it lies wholly in it; one the page has in no
  section is read so too, and written in it the first time a hand places it
  or locks that section. A locked section takes in nothing: what is drawn over
  it is on the page, and stays in the hand.
- **BRD-05** Given a screen, a section or a zone, when they rename it, then
  the new name shows everywhere, the agent's outline included. Its name on
  the canvas is its handle: a press takes what it names and drags it, a
  double click renames it, a section or a zone where the name is written,
  Enter, Escape or a press elsewhere keeping what was typed. A screen's
  file takes another name too (its path), refused while another screen of
  the board holds it, and what other screens link by the old name is not
  rewritten; a screen takes another height, the floor of its frame: a content that is
  taller keeps the height measured, never cut; and a screen goes to another page of its board, where it lands
  on the page itself, its place kept, with its content, its comments and
  its history. The file's name and the height through the API and the
  connector's `move` alone; to another page, from the editor too, with the
  section that holds it or without (BRD-72).
- **BRD-06** Given objects — an arrow, a note, a shape, an image — when
  drawn, then they sit on the page or in a section like screens (BRD-04),
  never inside a screen. A note, a
  text or an image laid on a screen shows over it at every zoom, its live
  page included.
  - **Words** are written in place, with the text tool (T), or by a double click
    or Enter on a text, a shape or an arrow, its label then. The field is the
    browser's own, laid on the words as they are drawn: nothing moves as it opens
    or closes. Escape or a press elsewhere keeps them, one change and one undo; a
    text left empty goes. When another person changes these words or removes the
    object meanwhile, theirs stays and what was typed goes on in a text beside
    it, which a message says. A part of them selected, a bar over it writes it
    bold (⌘B), italic (⌘I), struck (⇧⌘X), as code (⌘E) or as a link (⌘K) to a
    page or a mailbox; the first four go for what is typed next too. A link is
    opened from that bar, or by a press on its words with ⌘ held or with the
    hand tool, in a tab that knows nothing of the board. Past 500 parts written their
    own way, what is typed or pasted takes the look of the words before it.
    Words pasted on the page are a text at the pointer, selected, no longer than
    a text may be. A text keeps one of its four sizes: it is turned, and offers
    no corner to pull.
  - **Images** are dropped, pasted or chosen, several at once: each is sent, then
    all are placed together where they fell, in rows with a gap between, one step
    to undo. A person's writes of a minute spent (120), the rest waits for the next
    one. A file refused leaves the others placed, and is counted with its reason.
    A drawing in SVG, a file or its source pasted (Figma's "Copy as SVG"), is
    placed as the picture this browser makes of it: no SVG is sent nor kept.
  - **A video** is placed as an image is: chosen with the bar's image button,
    dropped or pasted, an MP4, a WebM or a QuickTime file of 200 MB at most.
    It is an image object, its first frame, which carries the video it plays:
    moved, resized, selected, undone and seen arriving by the others as an
    image is, and drawn as that frame wherever a video does not play (a page
    seen from afar, an archive, a preview). Nothing of the video is loaded
    before it is played: a button over its frame plays it in place, its sound
    off, sharp at every zoom; played, a bar shows while the pointer is over it
    (play and pause, where it is, the sound), and a video moved out of the
    view is let go. A file past 200 MB is refused before a byte is sent, one
    this browser cannot read is said so, and the upload's progress is said as
    it goes.
  - **Why 200 MB**: a minute of a computer's screen recorded at its own
    resolution, or three of a phone's film, fit; a board shows a video, it is
    no place to keep films, and the organization's 5 GB hold twenty-five of
    them at the most.
  - **How it is sent**: no request carries it whole. The page sends it in
    parts of 8 MiB in base64 (`POST /api/v1/boards/{id}/videos` with the
    first, declaring its type, size and SHA-256, then `PUT` for each after),
    which the API hands to the store's upload in parts: the API never holds
    more than a part, made whole by the store, then read back a range at a
    time to check its size, its SHA-256 and its type, read from its bytes. An
    upload begun more than 50 minutes ago, of another board, a part missing,
    or bytes unlike those declared, is a 409 `CONFLICT`, sent again from its
    start. The organization's 5 GB are judged before the first part is stored
    and before each after; the parts of a video refused are deleted at once, those
    of one never finished by the daily cleanup, past an hour. The video is served at the board's signed address by ranges of
    4 MiB at most (206), which Safari needs to play, never read whole; a copy
    of the board copies it in the store, never through the API.
- **BRD-07** Given an agent writing a screen, then it appears or changes on
  every open board within 2 seconds, marked as the agent's for a moment. A
  page with no script changes in place, its scroll, its fields and the words
  being typed kept; any other is loaded again under the one shown, which
  leaves once the next has painted, its scroll given back. A page takes the
  place of its still once it says that it has painted, however long that is, so
  no screen turns blank as it goes live. While the view moves, a computer's
  screen shows an image of it at twice its width, narrower on a very long
  page, so it is as sharp at 100 % on a 2x display as the page that follows. A part or a sheet that
  changes many of them has them read again a few at a time, as any page is.
  A change says on which boards it is: a tab that shows another reads nothing
  again.
- **BRD-08** Given others on the board, then their avatars show in the bar
  and their cursors on the page, named, and what each has selected,
  outlined in their colour (its first 60). What one of them drags moves as they
  drag it and, let go, shows where it was saved as soon as this tab has read it:
  whoever takes it next takes it there. Who reads the board by its public
  link (BRD-41) shows there too, as a visitor: an avatar each in their
  tab's colour, nameless, the first three, then counted; no cursor yet.
  Who leaves is gone from the bar at once, their server stopping for a
  deploy included: their tab joins again on the next.
- **BRD-09** Given a `viewer` or a `commenter`, then only the hand and the
  comment tools are offered; on a phone, every person looks, comments and
  plays, and nobody arranges. A computer's window as narrow as 640 px, which a
  page zoomed to 200 % is, keeps the whole board.
- **BRD-10** Given any change by hand, then it is saved within 2 seconds
  ("Saved · 14:02"); a save that fails says so and keeps the change on
  the screen until it goes through. The tab closed or reloaded sends what
  waits at once, and the browser asks first only when something would be lost
  still. However much waits, it leaves in requests the server takes.
- **BRD-21** Given a gesture by hand in this tab — a move, a resize, a
  creation, a deletion, a rename of a zone or a section, a change of zone or
  section, an image removed — when they press ⌘Z or choose "Undo", then it is undone: the
  page is as it was just before it, saved, and seen so by every person on the
  board. A deleted zone or section comes back with what it held; a deleted
  object or image under its own id, its image whole.
- **BRD-22** Given a gesture undone, when they press ⇧⌘Z or choose
  "Redo", then it is done again; given a new gesture after an undo,
  then nothing is left to redo.
- **BRD-23** Given a gesture of theirs on the stack, and another person, or
  an agent, who changed since what it touched (moved what they moved,
  renamed what they renamed, deleted what they made, filled the zone they
  drew), when they undo, then what the other changed is left as it is once
  this tab has heard it, the rest of the gesture is undone, and a sentence near the bar says so:
  "Undo skipped: … changed since." Nothing else
  breaks, and their next ⌘Z goes on to the gesture before. A change not yet
  heard here is judged as the undo is saved, and stays too (BRD-29).
- **BRD-24** Given the others' gestures and the agents' writes, then no
  undo or redo of theirs ever reaches them: each person undoes only what
  their own tab did.
- **BRD-25** Given a drag, a typed name, or a drop of many things at once,
  then it is one step to undo, not one per frame or per thing. The last
  hundred gestures of each page can be undone; past that the oldest is
  forgotten, and a reload forgets them all. Going to another page and back
  keeps that page's steps.
- **BRD-26** Given a Mac, then ⌘Z undoes and ⇧⌘Z redoes; elsewhere Ctrl+Z
  undoes and Ctrl+Y or Ctrl+Shift+Z redoes. Given the cursor in a text
  field — a name being typed, a note, a comment, a search — then these keys
  belong to the field and the board's steps are untouched.
- **BRD-27** Given the board's bar, then "Undo" and "Redo" sit in
  it as two buttons, each with its shortcut in its tooltip, greyed while it
  has nothing to do. A
  `viewer`, a `commenter` and a phone have neither, and no key does
  anything.
- **BRD-28** Given an image removed, then "Image deleted" says so with
  its "Undo", which undoes that removal even after other gestures,
  exactly as ⌘Z would have; once a day has passed since the removal, the
  image may not come back, and the board then says "This
  image may not come back." instead of placing it.

### Changes set aside

What I change is saved only on what I had seen: on a thing another person
changed since my tab last read it, theirs stays, mine is set aside, and one
sentence says how many.

- **BRD-29** Given my saves held back by a cut (offline, or a save that
  fails, BRD-10) while others arranged the page, when they go through,
  then each change of mine on a thing another changed meanwhile, a version's
  restore included, is set
  aside and theirs stays; the rest of mine is saved; the page is read again
  and drawn as it now is; and the board says, where an undo's skip and an
  image's removal are said, "3 changes set
  aside on 3 screens: someone else touched them meanwhile.", the number being
  the things set aside. The sentence stays until my next gesture. Nothing
  of mine is dropped without being counted there.
- **BRD-30** Given two people moving the same screen within the same
  seconds, each from a page that did not yet show the other's move, then
  the move saved first stays, the second is set aside, and its tab shows
  the screen where the first put it with "Your change to … was set
  aside: someone else touched it meanwhile." Given the second person's tab
  had already shown the first move when they made theirs, then theirs is
  saved: what one has seen, one may change.
- **BRD-31** Given another person deleted a zone, a section, an object or a
  screen, when my change on it arrives, then it is set aside and counted
  in the same sentence; what they deleted stays deleted, in the archives
  for what goes there.
- **BRD-32** Given another person who only looked at a thing (selected it,
  followed someone onto it, played it), a screen whose drawing changed its
  height, or a screen whose content an agent wrote again, then my move or
  resize of it is saved: only a change of what my change writes sets it
  aside. One person moving a zone while another renames it: both stay.
- **BRD-33** Given one gesture of mine over several things, some of which
  another changed since and some not (five screens dragged together, two of
  them moved meanwhile by someone else), then the three others are saved
  where I put them, the two stay where the other put them, and the
  sentence counts 2. A zone or a section of mine set aside keeps what it
  holds: its sections and screens stay inside it, where the other left
  them, and the sentence counts it as one.
- **BRD-34** Given an agent writing a screen's content while I move that
  screen, then both stay: its content and my place. An agent's link is
  refused the page's batch, as today; once a later lot opens the batch to
  agents, an agent's changes are held to the same rule as a person's.
- **BRD-35** Given a rectangle, an ellipse, an arrow or a text drawn with the
  toolbar, then it stays seen once the page is read again, in the theme's
  ink, light or dark; one click inside a shape selects it, in a zone or not,
  and it stays selected. A text, an arrow or an image over a shape keeps its
  own click, and so does a screen inside a shape with no fill; one under a
  filled shape is reached by a box selection.
  With no pointer, a tool taken by its letter draws on Enter, in the middle of
  the view: a shape, a text, a line, an arrow or a section, then selected, which
  the arrow keys move.
- **BRD-36** Given screens that arrive on the open board while none of them
  is in view (an agent writes them, or a page read late brings them), then
  "Show the new screens" is offered, which fits the view on them; the
  offer ends once one of them is in view.
- **BRD-42** Given a board with no background of its own, then its canvas
  wears the theme each person reads the product in, light or dark: its page,
  its ink, its zones' tints follow it, and change with it at once. What has a
  colour of its own, a zone, a section or an object someone coloured, keeps
  it in either theme. When who may edit it picks a "Background colour" in the
  menu — one of a few, any other picked or typed — then the board's pages
  are drawn on that background for everyone, its public link included, in
  any theme, until "Back to the theme's background" gives the theme's back; what
  has no colour of its own (a line in the board's ink, a section's panel, a
  title) takes the ink that reads on the background, dark on a pale one,
  light on a dark one. A text with no colour of its own over a shape filled
  with one takes, as it is typed and once kept, the black or the white that
  contrasts most with the fill, the same in both themes; a colour chosen for
  the text is kept as it is.
- **BRD-47** Given a board's card, when who may read the board chooses
  "Duplicate…" in its menu, names the copy and picks a project they may
  create a board in, of this organization or of another they belong to, then
  the board is copied whole there: its pages, its sections and objects, its
  screens and parts with their files, the images placed on it, each arrow
  joining the copies of what it joined. Copied to another project, it brings
  the project's images and variables sheet its screens and their parts name,
  and the images that sheet names, where that project has none by that name;
  the project's other images stay where they are. Copied to another
  organization, the one it leaves says so in its log, without saying where
  it went. Its history, its comments, its shares and its public link are not
  copied. Its screens' images are, so the copy is seen from afar at once;
  those of a board that finds there another file or another sheet by a name
  it loads are drawn again, as are the last of a very large board. Until its
  image is drawn, a screen seen from afar holds its place, tinted, never an
  empty section. Its files are copied by the
  store, whatever their size, never read through the API. The copy counts in
  its organization's bounds, judged before a file is copied. Once made, its
  confirmation offers "Open", which opens it in the organization it went
  to. What an
  organization places on its boards (a file, a video begun, a board copied)
  is bounded too: 5 GB in half an hour (429), so several copies asked at
  once, or videos never finished, cannot fill the store. An agent link copies a board
  within its own organization and scope (the connector's `duplicate`). From
  the same menu, who may edit the board deletes it, once confirmed.
- **BRD-48** Given zones, sections or objects selected, then the style
  panel shows their width and height, to the unit, each empty when the
  selection's differ. A side typed is written on Enter or as the field is
  left, from the top-left corner, one step of the history for the whole
  selection: a line's and a drawing's points are stretched with their box,
  an image keeps its proportions, and a text is left alone, its room being
  its size's and its words'. An image selected shows its size and nothing
  else of the panel.
- **BRD-46** Given a board opened, then its page shows the product's mark
  over a loading track, centred and alone, until the canvas is mounted and
  its first pictures are drawn, two and a half seconds at most; the page
  then shows whole, never screens coming in one by one.
- **BRD-41** Given a board, then it is private: only who was given access
  opens it. When who may share it turns "Public link" on in its share
  sheet, then anyone holding the address reads the board, signed out: its
  name, its pages and what each holds, on a computer the canvas with the hand
  alone, on a phone the reading list; nothing is changed, and nothing of the
  organization, the project or its people is shown. Those on the board are
  told a visitor reads it (BRD-08); the visitor hears nothing of them. Turned on twice it is the
  same address. Turned off, the address opens nothing ever again, and turning
  it on anew makes another; the signed addresses of the images and screens a
  visitor had already loaded last until they expire, an hour and a half at most; an archived board's address opens nothing, nor
  does a board's whose project is archived, until it is restored: neither its
  reading, its visitors' presence nor a request to change it. The
  address is never indexed, and one address reads at most 120 times a minute:
  past it, or with the API down, the page says to try again, never that the
  board is not there.
- **BRD-39** Given zones, sections or drawn objects selected by who arranges,
  or a drawing tool in hand, then a panel comes in from the right edge with
  what each kind has: a colour for all but an image (BRD-37), the theme's ink
  shown while none is chosen, never a colour it does not wear; a shape's fill,
  or none, behind a tab of its own over the same colours; the project's own
  colours offered first, by their names, sixteen at most (DSG-19), then a chart
  of ten greys and ten hues at five strengths; a line's width (auto, thin, bold, extra bold) and how it is drawn (plain,
  dashed, dotted) for an arrow and a shape; a rectangle's and a diamond's
  corners, sharp or round; an arrow's path, straight, curved or by elbows, and
  its heads, none, one or two; the face (plain, hand-drawn, code) and the size
  (S, M, L, XL) of a text or of a shape's words, and the side these are
  written from. A choice is applied to the
  whole selection at once, one change of the page, undone and redone, and is
  kept in the browser for the next object drawn, on every board. The Diamond
  and Line tools draw a diamond and a plain line. A shape just drawn stays
  selected, and the toolbar shows the tool the board holds: back on the
  pointer once a shape is drawn, or on the one a key names. A button of the
  bars pressed with the pointer leaves the keys to the board, and so do a page
  that opens and a panel that closes. Duplicating (⌘D, or a drag with Alt),
  copying and pasting, and deleting act on what is
  selected. What is copied (⌘C, ⌘X) is pasted at the pointer on
  this page, another page or another board, with the sections it holds, its
  groups and the arrows between what is copied, up to what a
  page holds; a screen, its agent's file, is not copied, and what is cut with
  one in it is not taken away: it waits to be pasted (BRD-72). A text drawn in a
  coloured shape takes the ink that reads on its fill, not the shape's colour
  (BRD-42). What is moved snaps to the others' edges and middles,
  guides drawn; two things or more selected, screens, sections or objects,
  are lined up on an edge or a middle, three or more spaced evenly, the arrows
  bound to them following their ends. A zone or a section with no colour of its own wears its
  depth's grey, each level one step further from the board's ground, its
  title's pill in the same grey. Opening a page writes nothing on it, a text's
  measure included.
- **BRD-40** Given a line, an arrow, a shape or a pencil's stroke drawn with
  no width chosen, then it takes the width that suits the zoom it is drawn at,
  between one and two pixels on screen there, and the page keeps it: an arrow
  drawn between zones with the page far out and one drawn between two small
  frames up close both come out the right size, and each scales with the page
  as everything does. A width chosen in the panel (thin, bold, extra bold, as
  seen at the zoom it is chosen at) is kept as it is for every line drawn
  after, wherever, until "Auto" is chosen again. An arrow's head is as large
  as its line asks.
- **BRD-38** Given a zone or a section, when its bare ground is clicked, then
  it is selected, the deepest one under the pointer, as a press on its name
  or its edge selects it; selected alone, it is dragged from anywhere on its
  ground with all it holds. A press dragged from the ground of one not
  selected stays a box selection.
- **BRD-37** Given zones, sections or drawn objects selected by who arranges,
  when they choose a colour in the bar — one of the chart's, or any other typed or
  picked — then each wears it everywhere the page is shown: a zone's and a
  section's tint and title, a shape's, an arrow's and a text's ink. "Default
  colour" gives the page's own back, a zone's tint by its id, the theme's
  ink for an object. It is one change of the page: undone and redone, and set
  aside as a rename is when another changed the look meanwhile. An image and
  a screen have no colour: their look is their file and their page.
- **BRD-43** Given the Pencil tool (P), when they draw a line freehand, then it stays on the page
  as drawn, in the colour and the width the panel holds for it, and the pencil stays in hand for
  the next line. A line is kept as its points, a thousand at most to a tenth of a unit: a longer
  one is thinned, its two ends kept. It is selected, moved, recoloured, widened and deleted as any
  object is.
- **BRD-44** Given another person on the board, when they choose that person's avatar, then their
  own view shows what that person's shows, as it moves and whole whatever the two windows' shapes,
  the board lit all around in the person's colour and a pill naming them. The person changing page
  takes them along. A wheel or a press on the canvas, Escape, the avatar again or "Stop" gives
  the view back; the person leaving the board ends it eight seconds later, and says so: back before that,
  their page loaded again or their network cut, they are followed on. Two people never lead each
  other: when the person followed starts following back, the first follow ends, said so, and the
  one who was followed leads.
- **BRD-45** Given the board's menu, then it holds a search, the four boards last changed but the one
  open, each by a picture of its own and its folder's name, and the organization's folders, each
  folding its boards; at its foot the person and two buttons. Words in "Search for a board" search,
  in one request once the typing pauses, every board of the organization the person may open,
  whatever its folder and an accent read as its letter, found under their folders in place of the
  rest, "Boards · Cod'Hash" over them; none found says so, naming the organization. "Preferences"
  turns the same panel to what is seldom changed: the theme, the board's background, its ground,
  the cursors, the loops and the agents' camera, then the actions, the shortcuts and the way out.
  On a phone it holds what needs no canvas.
- **BRD-49** Given "Recents" in the sidebar, above the projects, then the
  organization's boards the person may open are shown as their cards, the
  last changed first, whatever their project, each naming its project,
  twenty-four at most, as Figma's recent files; a board archived or one
  the person may not open is never among them. A search over them keeps, as
  it is typed, the cards whose board or project holds the words, then names
  the projects and the other boards that do; Cmd or Ctrl and K go to it. The home shows the
  last four of them (STA-28); for who may make nothing, it is this page, and
  while no project has a board, its first project's.
- **BRD-50** Given a live screen on the board and a person who may change
  it, then with the select tool it is edited as a design tool's frame, with
  no mode to enter. The page sees no pointer meanwhile: nothing in it moves
  under what is aimed at, and the pointer keeps one look. What a press would
  select is outlined, and only that: the element of its file under the
  pointer, a word with its text, a drawing or a button whole, and seen from
  afar what holds a thing under 8 pixels of the window. The board draws the
  outlines, over the part of the element one sees, of one width at any zoom.
  An outline is kept
  to 6 pixels past its element's edge, what holds an element is outlined
  once the pointer rests on it, and a press on what fills the page takes the
  screen. A press whose hand slides by less than 4 pixels selects, at any
  zoom, its parent shown dashed and its size under it; a second press goes
  into it, the caret in its words, to type, select and erase as in any
  editor, the elements they hold kept, Escape or a press elsewhere keeping
  them; Escape climbs to the parent, then to the screen itself; Delete
  removes the element selected, one placed absolutely is dragged, and a
  press dragged moves the screen, which a press on its name selects, and a
  double press on its name renames. A tool's key and the secondary button
  answer as over the bare board. With the hand, the page plays its hovers
  and nothing in it is outlined. A video, an audio and what the page marks
  `data-cb-live` take their presses themselves, the first one included, with
  no move before it: once a page is ready, or a wheel moved the view, the
  pointer is handed to what stands under it. A press made as the pointer
  arrives selects what it lands on, though the page was too busy to have heard
  that the pointer is in it; a click that a page's own script makes stays that
  page's. A wheel, two fingers that scroll
  and a pinch, in Safari too, are the board's to the end of the gesture wherever
  they begin, over a page as over its ground. A screen shown as a still
  turns live under the pointer. A page is believed on nothing it says
  (decision 0032): an edit is heard from the page in edit alone, and a page
  that floods the board is taken away, its still in its place. The board
  hears which element is outlined and which are selected, up to 50, and may
  itself select some, outline one, or try a style on them, written nowhere
  and taken off as it gives up.
  Who may only read, a visitor of the public link included (BRD-41), uses a
  screen in place by a double press, a button in view and Escape leaving it. Each change is written to
  the file at once, read against the file the page was served with: a write
  since is refused 412, never overwritten, and the words are sent again
  against it where their element still stands; words bringing an element they
  did not hold are refused. An element a script made, or one of a part, is
  not changed there.
- **BRD-51** Given a board's page tabs and a person who may change the
  board, then a double press on a tab renames its page in place, and the
  open page's menu, beside its tab or by its context menu, renames it or
  sends it to the archives with what it holds, for 30 days, once confirmed;
  the board's last page stays.
- **BRD-52** Given drawn objects and who arranges, then they are grouped
  (⌘G) and ungrouped (⇧⌘G), a group selected and moved whole; locked
  (⇧⌘L), out of reach of a press until freed; and put in front of the
  others or behind them, or one step past the next object they overlap
  (⌥⌘], ⌘], ⌘[, ⌥⌘[). Each is kept by the page, undone and redone. The
  secondary button opens the board's own menu, in the person's language:
  for the objects pressed, with their group, their group, order, copy as SVG,
  lock and removal; for a screen shown as a still, or a screen's name, its actions
  (BRD-53) and the whole of it in view; on the bare page, the whole page in
  view and freeing what is locked. The bar places a
  sticky note or a tag where the view looks, its caret put in it at once,
  its words written dark on its fill from its top corner and moving with
  it; one double press opens them again, and as they are typed they wrap
  in it and it grows to hold them. It is one shape with its words (decision
  0036), at its left edge and at mid height: the format holds no other height
  for them.
  - **Copied as SVG**, what is pressed and all it holds goes to the clipboard
    as the board draws it, to be pasted in Figma or in any editor of drawings:
    lines stay lines, words stay words in their face and at their size, a
    section is a box by its name, a screen and an image are pictures twice their
    size, 1,920 px a side at most. No signed address leaves the board with it.
  - **What an editor does not know, it does not lose** (decision 0036): an
    object redrawn by one that does not say `format: 2` keeps its angle, an
    arrow's route, tail and label, a shape's words and how they are written,
    and the marks of a text, which follow the words that changed. One that
    says it writes the object as it sends it: the board does, for its gestures
    and for what undoes them, an image's angle, lock and order included.
  - **A section and a screen too** have groups, a lock and a layer, of the same
    names and meaning as a drawing's, and one group may hold all three. A
    `hold` writes them on a section or a drawing, a `holdScreen` on a screen:
    what it does not name stays, `null` takes it away. They follow the thing
    through a version, a copy, the archives and a public link. A group is
    eight names at most, of 64 characters. The page keeps them.
- **BRD-53** Given one screen alone selected by who arranges, then a bar at the
  right edge offers what is done with it: playing the prototype from it,
  commenting on it, renaming it.
- **BRD-54** Given a screen, then what it holds is read as a person reads
  it (`GET /api/v1/boards/{id}/screens/{path}/tree`): each element by what it
  is and says ("Button · Ask for a demo"), never by its tag; a wrapper that
  adds nothing skipped; three blocks or more that follow one another alike
  under one line. What a script makes, and what a part holds, is not there.
- **BRD-55** Given a board open on a computer, then its layers open at the
  left from the bar, over the board, and close again, as the person last left
  them in this browser. They show what the screen selected holds, as BRD-54
  names it, each element on its own line: searched by its words or by what it
  is, walked with the arrows, a line pressed selecting its element, several
  with Shift, ⌘ or Ctrl. A screen of thousands of elements draws the lines in
  view alone. An element pressed in the screen's page has its line opened to and
  picked; a line under the pointer, or picked, is outlined in the page. With no
  screen selected, with several things, or by the page's name over a screen's
  layers, they show the whole page instead: each section with what is in it, the
  screens, then what is drawn, by its words or by what it is. A line pressed
  there is selected on the board and brought to the view, a screen's then opened
  to its own layers; each is locked and freed from its line. Two other tabs show the board's parts and the project's
  `variables.css`, its values changed there (DSG-19). Who may only read reads
  them all the same.
- **BRD-56** Given the layers and a person who may change the board, then an
  element is renamed, hidden, locked and moved, by a drag or by its keys. Each
  is written in the screen's file at once and can be taken back from the
  sentence that says it; a file someone else wrote since is left as it is, the
  person told and the layers read again. A hidden element is out of the page
  on the board, in play and in an export, and stays out when its layout is
  set. A locked one, and what it holds, is only renamed or hidden by hand
  until it is freed, and leaves with nothing that holds it; an agent still
  writes the screen whole. The names and the locks stay out of what is exported.
- **BRD-57** Given an element of a screen, then a person who may change the
  board sets its look by hand: its text's, its size, its layout, its inner
  space, its corners, its ground, each written in the element's own `style`
  and in no sheet; and what an image shows, among the project's images, with
  its description. A value is one of the project's variables or is written in
  full: a second declaration, an address or a value left open is refused. A
  panel at the right shows it once an element is picked in the layers: a text
  its words first, an image its picture and its description, a block how it
  lays what it holds, several what they have in common. A variable shows by
  its name; a value written in full while the project has variables for it
  bears a mark, and the closest variable is set in one press. The values are
  read in the screen's file and the project's sheet, never by running the
  page: what a script sets shows as not set. A value dragged is seen on the
  screen as it goes, and written once it is let go. What is typed stays in its
  field, and the focus there, when it is refused, while a change is written or
  taken back, and as long as its element stands in what someone else writes;
  what is picked, or typed in, while a change is written or taken back stays
  picked, and is followed by the words it has then.
- **BRD-58** Given an element, then a person who may change the board doubles
  it, removes it, or adds beside or in it a title, a text, a button, a block,
  an image or a part of the board. The API writes what is added; no markup
  comes from the browser. An element whose file never writes its end is
  neither removed, doubled nor moved, and nothing goes after it: the end of
  what holds it would go with it.
- **BRD-59** Given a change by hand of a screen's elements, then its answer
  says what takes it back, to the byte, and what takes it back can be taken
  back too. Only what the API answered is accepted, on the very file the
  change left: anyone's write since refuses it, and stands.
- **BRD-60** Given a value of the panel, then it is dragged by its name,
  stepped by the arrows, by ten with Shift, or typed, a sum such as `16*2`
  worked out. The field follows at once and the screen is written once, as
  the gesture ends.
- **BRD-61** Given changes made by hand in the page's screens, to a component's
  settings (DSG-13) or to the project's tokens (DSG-19, DSG-24) from the board's
  panels, and gestures on the board, then ⌘Z and the bar's two buttons take them
  back in the order they were made, and make them again: the person's own in this
  tab, one still being written included, never another's. A component changed
  everywhere is one step, however many screens show it. A file written since by
  someone else keeps what it holds, the person told, and its earlier changes
  are no longer offered; an undo the API did not answer can be asked again.
  What a kit or another board brings (DSG-21, DSG-22) is no step of it.
- **BRD-62** Given a screen where something goes on moving (PRO-13), when it is
  seen on the board without its live page, then its loop plays in its place, its
  sound off: the four nearest the centre of the view at most. They stop while the
  view moves or a hand is at something, and go on from there once all is at rest.
  A loop fades in over its picture once its first frame is there, and out before
  it goes. A screen keeps its picture alone under 120 pixels wide, where it
  overlaps another, past the size at which its loop would look less sharp than
  its picture, and for a person who asked for less motion. Whoever would rather
  not see them stops them all, and has them back, from the menu, kept in their
  browser as their ground is; from the bar for a board opened by its link.
- **BRD-63** Given a board, when ⌘K or Ctrl+K is pressed, or the palette chosen in
  the menu, then a field opens over it and a word typed there finds a screen, a
  section, a drawing by the words written in it or a page of the board, a screen
  of another page, another board, or
  anything the bars, the menu or the right click do, its shortcut beside it.
  Case and accents aside, a name that is the word comes first, then one that
  starts with it. What is read on the way comes under what was already there, so
  that the answer about to be taken never moves. Enter goes there or does it:
  a screen, a section or a drawing is brought to the view as in the layers panel. Closed on
  nothing, the palette gives the keyboard back to what had it, a field or a
  screen's page among them. The keys open it wherever the keyboard is on the
  board, but in a page in use, which keeps its own, and on the words of a text
  selected, which they link (BRD-52). It offers a reader what a reader may do. The
  desktop app's own "Go to…" keeps ⌘P.
- **BRD-65** Given a stylus and the Pencil tool, when a line is drawn, then it is
  wider where it was pressed harder, and the page keeps how hard at each of its
  points: moved, resized, widened, copied or undone, even in a tab opened before
  the page knew it, the line stays as drawn.
  Where nothing tells it (a mouse, a finger, a stylus that cannot), it is wider
  where the hand went slow, and letting go of it changes nothing of it. A line
  the page kept before that is drawn as it was. The hand that holds the stylus
  rests on the board and does nothing there: neither while a line is drawn, nor
  before it, what the palm began being taken back as the stylus comes down, nor
  between two. The Pencil
  a stylus drew with hears no finger alone until another tool is taken, and two
  fingers move and zoom the view between two lines. On a tablet, upright or
  flat, the open page's tab and the whole bar are in view: the project's name,
  then the board's, leave them their room first, and are in the menu.
- **BRD-66** Given a screen once drawn, when something does not hold in it, then
  a mark at the end of its name's line says it, a long name cut short of it: a
  page wider than its frame, a text cut by its block or out of it, texts over one
  another, targets under 24 px one against the other (WCAG 2.5.8). The agent is
  told which, by their words, in the board's outline, beside the links to a
  screen the board does not hold, which the map of the prototype marks (PRO-11).
  Written again without it, a screen is marked no more once drawn. What is made on purpose is not said: a text ended
  by "…" or kept to a number of lines, a row that goes on past its frame, a
  page that keeps itself from scrolling sideways, a faint word behind another, a
  link in its sentence, one the keyboard alone shows. Whoever may not edit the
  board, a visitor of its public link among them, is told nothing of it.
- **BRD-67** Given one element picked in a screen, whether the layers are open or
  not, when the pointer is over it, then a person who may change the board finds
  on it the handles of its inner space, of the gaps between what it lays in rows,
  columns or a grid, and of its four corners as one. One dragged is seen on the
  screen as it goes, its value beside it in the screen's own pixels, and written
  once it is let go, as the panel writes it (BRD-57), one step undone. Alt sets
  the side it faces too, with Shift the four; Shift alone goes ten by ten. Escape
  gives it up, and so does a file someone else writes meanwhile. The element
  stays picked, once written as once undone. None shows on an element turned,
  scaled or in a line of text, nor on one seen too small to hold them: the panel
  sets the same values, at the keyboard too.
- **BRD-68** Given a large board opened from afar for the first time on a browser,
  then its screens are read from a few pictures that hold many, never from an
  image each, and are seen at once rather than one after another. One changed
  since those were drawn, or lying on another, is read from its own image, as every
  screen is from closer than they are sharp. They are drawn again as each quarter of
  a minute with a change ends, the board's preview with them: the last image of a
  burst is in both.
- **BRD-69** Given a browser that gives no graphics card, its hardware acceleration
  off or its graphics process fallen, when a board opens in it, then the board is
  all there and is worked as anywhere, slower, and one sentence says that the
  browser is why and what to do about it. It stays until it is closed, and comes
  back with no other page nor board until the app is opened again.
- **BRD-70** Given a board's share window, when who may share the board
  publishes the open page or one of its sections, under a name, with a first
  screen and a format if they choose, then that prototype has an address of its
  own. Opened with a section selected, it proposes that one; each is told by what
  holds it ("App › Home"). A board publishes up to 50, listed there with what each shows; its name,
  its first screen and its format change, its address and what it shows never do.
  Each act is in the audit log.
- **BRD-71** Given a published prototype's address, then whoever holds it plays
  its screens signed out (PRO-21), and learns nothing else: not the board's
  name, its other screens, nor whose it is. Cut, the address opens nothing ever
  again. While its section, its page, its board or its project is in the
  archives it opens nothing either, and it opens again once that is restored. A
  first screen that is gone leaves the usual one. The addresses of its screens
  serve its screens alone, whatever other name is tried under them, and stop
  within ten seconds of the cut; the project's assets, its fonts and its
  variables sheet, which any screen may load, are served beside them.
- **BRD-72** Given screens, sections and drawings of a page, when who may
  arrange sends them to another page of the board, then they all go in one
  change or none does: a section with all it holds at any depth, its screens,
  what is drawn in it or lies wholly on it, and what waits in the archives,
  each at the same place in it. They keep their ids, so their titles,
  comments, versions, links between screens, drawings' ties and published
  addresses go on as they were. An arrow whose other end stays keeps the line
  it had, and the screen the page's prototype started at starts nothing there
  (PRO-12). Up to 1,000 things named at once, whatever
  they hold; refused whole, and said, when the page they go to would pass what
  one holds, when a section would sit too deep there, or when one of them has
  gone. From the board: "Move to page…" of the menu that opens on a
  right click, and of the palette, puts them on the other page where they were
  on this one; ⌘X with a screen in the selection takes nothing away, and ⌘V on
  another page of the board brings it all at the pointer, in the section under
  it, or on the same page moves it there. ⌘Z sends them back where they were,
  the prototype's start too, in the order of the other steps (BRD-61), unless
  someone placed one of them since: it then stays, and the person is told. An
  agent sends them with `move` (`../agents/agent-links.md`).
- **BRD-73** Given someone who plays the board's prototype, a member, or a visitor
  by its public link (BRD-41) or by a published prototype's address (BRD-71), then those on the
  board see them in the bar: a mark of play on their avatar, which names the screen before them,
  and a mark in their colour on that screen, which follows them from one to the next. Choosing the
  avatar goes to that screen and follows them (BRD-44). A person who has the board open too is told
  by the tab that plays. A visitor has no name; the first three who play have an avatar each, the
  others are counted with those who read. They leave as they leave the page. A visitor hears nothing
  of anyone; a link names no screen but those it shows, and is not told of one it does not; nothing
  of it is stored.
- **BRD-74** Given an agent that writes a screen of the page open, then the view goes to it, with
  room around: a soft start, its momentum, a long landing, stepping back on the way when it is far,
  in 0.9 to 1.4 seconds. Of a page too long to be read whole, it goes to the element that holds all
  that changed, once the page says where it stands: at once, or from the screen whole when its page
  was not laid yet. Writes close together are one look that holds them all, looked at three
  seconds before the next; more than twelve at once are a change of the page, which moves nothing.
  A screen well in view already moves nothing either: its ring and its glow say it (BRD-07). Any
  gesture of the person's, a press, a wheel, a pinch, a key, stops the view where it is and keeps
  it theirs for thirty seconds; so does something selected, words being typed, a drawing tool in
  hand, a screen used in place or someone followed (BRD-44). What is written out of view meanwhile
  is offered once, by a pill that says so and "Follow", or by the sentence of the screens that
  arrive (BRD-36), and leaves by itself after twelve seconds; followed, the view goes there, then on
  with the agent. With less movement asked of the system, nothing moves. "Move to what agents
  write", in the board's menu, turns it off, in this browser.
- **BRD-75** Given an agent of the person's that is ready, on their machine (STA-17) or plugged in from
  the browser (HST-05), and a person who arranges the board, then the tools show its mark, which opens
  a field over them: the sentence, whose agent draws, where another one ready may be chosen, and the
  arrow. Sent, it is the run the start asks for
  (`../../decisions/0041-a-page-asks-the-app-for-the-agents-of-the-machine.md`), on this board. The
  tools stay in hand under it; its cross, the mark or Escape shuts it, and what was typed is found
  again. With no agent ready, nothing offers it.
- **BRD-76** Given that agent drawing, asked here or by the start, then one line over the field says
  what it does and to which screen, with "Stop"; a soft light of its maker's colour stands around the
  screen it wrote last, never blinking, and goes out at the end. Nothing is sent meanwhile: what is
  typed waits. At the end the line holds its last words, or why it stopped, until it is closed.
- **BRD-77** Given something asked on this board, then the field opens on the one conversation held
  there: the person's words, the agent's, and between the two a line, folded, for what it thought and
  did. Its last words lead there too. It is found again after a reload, as long as what holds it keeps
  it: the machine of ours until the agent is unplugged (HST-07), the desktop app until it quits.
- **BRD-78** Given an agent hosted for the person and not plugged in yet (HST-01), then the tools show
  its mark all the same, which opens, where the field would stand, what plugs it in; done, the field
  takes its place.

## Refusals

- A screen's code edited by hand, or its elements past BRD-50, BRD-56 to
  BRD-58 and BRD-67: no such tool.

## Out of scope

- Following a person, the others' selections: `v2`.
- Undoing another person's or an agent's work, or going back in time over
  everyone's: the board's versions (`docs/features/versions/history.md`), not ⌘Z.
- Undoing a page added, renamed, moved or deleted (BRD-02), a share, an
  export: their own forms and the archives.
- Undoing a screen's rename: its own form, outside the board's steps.

## Built so far

Every rule above is built. What proves each:

- BRD-01 to BRD-06, BRD-09 and BRD-10 by the API
  (`apps/api/tests/integration/modules/boards.test.ts`: a page's batch is one
  transaction, applied on an old revision, an archived node skipped), and end
  to end from a project's home to a page read again (`apps/web/e2e/boards.spec.ts`);
  what who may only look sees, and the page tabs
  (`apps/web/tests/modules/boards/boards.test.tsx`).
- BRD-04 and BRD-05 for a screen, moved into a section and following it,
  resized and renamed (`apps/api/tests/integration/modules/screens.test.ts`,
  `apps/web/e2e/screens.spec.ts`), its name in the agent's outline
  (`apps/api/tests/integration/mcp.test.ts`).
- BRD-06's image, sent, placed by the batch and served at a signed address,
  twenty dropped at once (`screens.test.ts`, `apps/web/e2e/board-draw.spec.ts`), and
  its video, sent in parts, checked, served by ranges and copied in the store
  (`apps/api/tests/integration/modules/screens-videos.test.ts`).
- BRD-07, a screen written, then written again, on its page within the write
  and its image drawn (`screens.test.ts`, `apps/web/e2e/screens.spec.ts`), marked as its
  agent's (`apps/web/e2e/agents.spec.ts`), and on every open board within 2
  seconds, a guest's only for what is shared with them, no tab reading another
  board's again (`apps/web/e2e/live.spec.ts`, `packages/data/tests/realtime.test.ts`).
- BRD-07, a wide screen's image at twice its width, made too for one drawn
  before there were any, with nothing announced (`screens.test.ts`, "a wide
  screen's sharp image"), kept on the machine beside the large one and decoded
  as a zoom begins
  (`apps/web/tests/modules/boards/canvas/kept-copies.test.ts`,
  `apps/web/e2e/screens.spec.ts`).
- BRD-08, the others' avatars, cursors and drags, nothing of them stored
  (`apps/api/tests/integration/modules/live.test.ts`, `apps/web/e2e/live.spec.ts`).
  A person whose access ends leaves the room at its next heartbeat, within 10
  seconds, and the key their tab posted moves with lapses within 30: until then
  they may still see cursors and drags, never a row's content.
- BRD-74, the view that goes to what an agent writes: its way
  (`packages/canvas/src/tools/flight.ts`, `flightTo()`, from a view to another and stopped at any
  time, `packages/canvas/tests/tools/flight.test.ts`), when it goes
  (`apps/web/tests/modules/boards/canvas/agent-camera.test.ts`), and end to end
  (`apps/web/e2e/board-arrived.spec.ts`). The element changed is told by the
  board's room as the write commits (`apps/api/src/modules/screens/changed.ts`,
  `changed.test.ts`), never stored.
- BRD-73, who plays the prototype is on the board
  (`apps/api/tests/integration/modules/live.test.ts`: a member's screen, a visitor's, and what a
  token does not show; `packages/data/tests/live.test.ts`,
  `apps/web/tests/modules/boards/play-presence.test.tsx`), end to end from two windows
  (`apps/web/e2e/live.spec.ts`).
- BRD-21 to BRD-28, local undo and redo: the history and what it skips
  (`apps/web/tests/modules/boards/engine/history.test.ts`), its bar and its keys
  (`boards.test.tsx`, `engine/keys.test.ts`), an image's removal
  (`removal-toast.test.tsx`), and end to end alone and against another person
  (`apps/web/e2e/boards.spec.ts`, `live.spec.ts`, `screens.spec.ts`).
- BRD-29 to BRD-34, changes set aside: each change carries
  the page revision its tab knows it through, and the batch sets aside one whose
  place or look another batch wrote since. Proven by the API
  (`apps/api/tests/integration/modules/boards.test.ts`, "a change on what another
  changed since", one stale case per op; `screens.test.ts` for BRD-30, BRD-32 and
  BRD-34; `boards.concurrency.ts`, two stale batches at once;
  `boards.isolation.ts`, an agent's link still refused), by the tab
  (`apps/web/tests/modules/boards/api-page-store.test.ts`,
  `page-changes.test.tsx`, `set-aside.test.tsx`) and end to end across a cut
  (`apps/web/e2e/live.spec.ts`).
- BRD-35, every tool of the toolbar placed with the mouse, read again, selected
  by one click, moved, undone and redone, in both themes
  (`apps/web/e2e/board-draw.spec.ts`; `packages/canvas/tests/tools/select-tool.test.ts`
  for which thing a press inside finds), and drawn on Enter
  (`packages/canvas/tests/board-editor.test.ts`, `tools/text-tool.test.ts` beside it).
- The hand's and the keyboard's gestures (`apps/web/e2e/board-gestures.spec.ts`), an arrow bent, a
  shape turned, the lasso, the eraser, Tab from one thing to the next
  (`apps/web/e2e/canvas.spec.ts`).
- BRD-48, a width typed for several things at once and taken back in one step
  (`apps/web/e2e/board-panel.spec.ts`).
- BRD-51, a page renamed in place and from its menu, and sent to the archives
  (`apps/web/e2e/boards.spec.ts`).
- BRD-36, screens arrived out of view (`apps/web/e2e/board-arrived.spec.ts`).
- BRD-06, words written in place, kept when another person
  changes or removes what they are on (`tests/modules/boards/canvas/words-editing.test.ts`), how
  a part of them is written (`marks.test.ts` and `words-bar.test.tsx` beside it), and end to end the
  words pasted, a link given to them and opened (`apps/web/e2e/canvas.spec.ts`).
- The canvas (decision 0037) for who arranges, who may only look, a public link and a version
  looked at; drawn and edited with no graphics card (`apps/web/e2e/canvas.spec.ts`); said in its
  place, with "Retry", when it cannot open
  (`tests/modules/boards/canvas/editing-canvas.test.tsx`).
- BRD-42, the words drawn, the ink that reads on the shape under
  them, and one order for sections, screens and objects
  (`tests/modules/boards/canvas/page-drawings.test.ts`).
- BRD-07, a page that takes its file in place (`apps/web/tests/modules/boards/page-script.test.ts`),
  those loaded again a few at once and what stands in a page's place until it has painted
  (`tests/modules/boards/engine/screens.test.ts`), and end to end one slow to paint, filmed as it
  opens and as it is written again (`apps/web/e2e/screen-paint.spec.ts`).
- BRD-50, a press come ahead of the board's word and a wheel to the end of its gesture
  (`page-script.test.ts`, `engine/screens.test.ts`), and end to end pressed in a busy page, and
  scrolled from over one as far as from the ground (`apps/web/e2e/page-hands.spec.ts`).
- BRD-07, a screen reaches nothing of the machine nor the network of who looks at it, over `http`
  nor `https`: local servers that count what they hear (`apps/web/e2e/screen-network.spec.ts`).
- BRD-07 and BRD-50, the live pages the canvas holds
  (`tests/modules/boards/canvas/live-screens.test.ts`), and the pointer goes between them and
  the board by `screen-hands.ts`, which plays no drag that no person made, nor one its page no
  longer has the pointer for
  (`tests/modules/boards/canvas/screen-hands.test.ts`).
- BRD-06's videos, played in place
  (`tests/modules/boards/canvas/board-videos.test.ts`).
- BRD-55, what the page holds and in which order (`tests/modules/boards/page-layers.test.ts`), its
  lines and a screen's (`tests/modules/boards/layers-panel.test.tsx`), and end to end from a line to
  the board (`apps/web/e2e/board-panel.spec.ts`).
- BRD-62, which screens play and when (`tests/modules/boards/canvas/screen-loops.test.ts`), and
  end to end a loop played on the board (`apps/web/e2e/board-loops.spec.ts`); what the worker
  records is PRO-13's.
- BRD-63, what answers a word and in which order (`tests/modules/boards/palette-entries.test.ts`),
  the keys pressed in a screen's page (`tests/modules/boards/page-script.test.ts`,
  `tests/modules/boards/canvas/screen-hands.test.ts`), and end to end each kind of answer, from the
  board, a field, a page and the menu (`apps/web/e2e/board-palette.spec.ts`).
- BRD-65, a line's pressure: as wide as pressed, thinned with its points and the same once let go
  (`packages/canvas/tests/freehand/`), kept and refused by the page, and by a tab that does not know
  it (`boards.test.ts`), carried between the page and the API (`api-page-store.test.ts`); the
  hand, the palm and the two fingers (`tests/modules/boards/canvas/hands.test.ts`); and end to end
  on a tablet, a palm laid as the stylus draws (`apps/web/e2e/board-stylus.spec.ts`).
- BRD-66, what a drawing finds in a page and what it takes for no fault
  (`apps/api/tests/unit/integrations/faults.test.ts`), told to the board, its outline and the map,
  and to no reader (`screens.test.ts`, `screens-prototype.test.ts`), worded on the phone's list and
  the map (`screen-warning.test.tsx`, `screens.test.tsx`), and end to end marked, then gone once
  written again (`apps/web/e2e/screens.spec.ts`).
- BRD-67, what a handle sets with each key, given up, and none on the page's word alone
  (`tests/modules/boards/canvas/element-grips.test.ts`), and end to end, each kind written, given
  up and undone with the layers closed (`apps/web/e2e/element-grips.spec.ts`).
- BRD-68, a page's pictures, their tiles and who is left out of them
  (`apps/api/tests/unit/modules/screens/far.test.ts`), drawn once a burst is over
  (`screens-drawings-load.test.ts`); on the web what a screen is cut from
  (`tests/modules/boards/canvas/far-pictures.test.ts`), each picture read once for all and given up
  for the screen's own image (`kept-copies.test.ts`); and end to end a first visit that asks for no
  image of a screen (`apps/web/e2e/board-from-afar.spec.ts`).
- BRD-69, said once and closed (`tests/modules/boards/no-gpu-toast.test.tsx`), and end to end as the
  board is drawn and edited without a graphics card (`apps/web/e2e/canvas.spec.ts`).
- BRD-72, what is sent to another page: all of it or none, its places, its
  ids, its archives, its prototype's start, its refusals and its way back
  (`apps/api/tests/integration/modules/sent-things.test.ts`; `boards.isolation.ts`,
  `boards.concurrency.ts`), the connector's `move` (`mcp.test.ts`), the menu, the cut and the paste
  (`board-context-menu.test.tsx`, `canvas/clipboard.test.ts`), their undo, refused or not
  (`use-sent-things.test.tsx`, `element-steps.test.ts`), and end to end, there and back twice
  (`apps/web/e2e/board-gestures.spec.ts`).
- BRD-75 to BRD-78, the person's agent asked on the board, and the conversation held there
  (`apps/web/tests/modules/boards/ask-bar.test.tsx`; `apps/web/e2e/ask.spec.ts`).
- BRD-70 and BRD-71, the published prototypes
  (`apps/api/tests/integration/modules/publications.test.ts`; `boards.isolation.ts`,
  `boards.concurrency.ts`), their part of the share window
  (`apps/web/tests/modules/boards/publications.test.tsx`), and end to end from it to a
  visitor's window and back (`apps/web/e2e/publications.spec.ts`).
- BRD-42, the board's background (`boards.test.ts`: changed, kept beside a rename, shown by the
  public link, given back, refused when no colour; `apps/web/e2e/board-draw.spec.ts`: the canvas the
  same in both themes, the background chosen in the menu and its scheme).
- BRD-41, the public link (`boards.test.ts`: private by default, read signed out, taken back, made
  anew, archived; `boards.isolation.ts`, `boards.concurrency.ts`; `apps/web/e2e/public-board.spec.ts`
  from the share sheet to a visitor's window and back; `apps/web/tests/public-links.test.ts`: a
  link taken back told from an API that does not answer).
- BRD-39, an object's look (`boards.test.ts` kept and refused; `api-page-store.test.ts` between
  the page and the API; `apps/web/e2e/board-draw.spec.ts` the Diamond and Line tools, the bar's
  choices kept, undone); the project's colours and the screens lined up
  (`apps/web/tests/modules/boards/properties-panel.test.tsx`, `apps/web/e2e/board-panel.spec.ts`).
- BRD-40, a line's width by the zoom it is drawn at (`packages/canvas/tests/shapes/line-width.test.ts`).
- BRD-38, a zone selected by a click on its ground (`apps/web/e2e/board-draw.spec.ts`).
- BRD-37, a colour of its own (`boards.test.ts` for the write and its refusal;
  `engine/history.test.ts` undone and redone; `apps/web/e2e/board-draw.spec.ts`
  chosen from the bar, kept by the page, given back by "Undo").

## Open questions

None.
