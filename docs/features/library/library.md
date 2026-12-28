---
status: building
prefix: LIB
cells: {}
---

# The library of references

## Intent

A person who wants a site or an app rarely knows how to say what it should
look like. The library holds real sites and apps chosen by us: said what they
want to make, it offers the nearest, each with what may be kept of it and how
it is made, and their own agent reads it as they do.

## Who may

Any member and any guest, and every agent link whatever it is opened on: the
library is ours, the same for everyone, and nobody changes it from the
product. Putting a reference on a board asks what drawing on that board asks.

## Rules and scenarios

### Searching

- **LIB-01** Given what a person wants to make, in their own words, English or
  French, then the references nearest to it come first: by the trade it names,
  the kind of work, the look and the colours it asks for, and a site it says it
  should be like. What it refuses ("not dark", "sans 3D") goes down.
- **LIB-02** Given a kind (a site, an app, a brand, a visual, 3D, a shop), then
  that kind alone is answered.
- **LIB-17** Given a type of screen (a landing, a pricing page, a product page, a
  sign-in, an onboarding, a dashboard, a list, a detail, an editor, a search, a
  map, a checkout, settings, a page to read, a chat), then the references that
  show one are answered alone. Each has one to three types, its main one first.
- **LIB-18** Given a device, a computer or a phone, then the references whose main
  picture is drawn for it are answered alone; with a kind and a type, each
  narrows what the others leave.
- **LIB-19** Given words that name a screen, English or French ("tableau de bord",
  "a checkout", "page de tarifs"), then the references that show that screen
  come before those of the trade alone.
- **LIB-03** Given a colour, then the references nearest to it come first, by
  what an eye sees, a page's ground counting for more than a detail.
- **LIB-04** Given any answer, then never three dark pages follow each other
  while another remains, but for who asks for dark ones.
- **LIB-05** Given nothing asked, or words nothing answers, then a varied walk
  through the whole library, trade after trade and screen after screen.

The same words always have the same answer: they are read against a lexicon of
ours (`apps/api/src/modules/library/lexicon.ts`), and no service nor model is
asked. A reference far under the best is not answered, down to three.

### A reference

- **LIB-06** Given a reference opened, then its large picture, two to four
  things that may be kept of it, its colours, its typefaces and its recipe: how
  it is made, in measures.
- **LIB-07** Given one of its pictures, then its address carries the picture's
  digest and a browser keeps it for good.
- **LIB-10** Given a reference anywhere, then its site's name and its link are
  there too, and who made it when we know.

### An agent

- **LIB-08** Given an agent link, then it searches and opens the library as its
  person does.
- **LIB-11** Given a person who asks their agent for a new page, an app or a
  direction and gave no reference, then the agent is told to search here first
  and to offer three: `references` answers eight at most, a line and a small
  picture each. The words say the kind and the screen (LIB-19): its definition,
  which every session pays, lists neither.
- **LIB-12** Given the one they keep, then `references` opens it, and tells the
  agent to take only what its person chose, to follow the recipe, and never to
  copy the site's words, its brand nor its pictures.
- **LIB-13** Given references kept, then `pin` puts them in the page's section
  "References", the one a start fills too (STA-09), each picture with its
  site's name and link under it, moved together; the section is made beside
  what the page holds when there is none.
- **LIB-14** Given a reference already on the page, then it is not put twice; given
  one the library does not hold, then nothing is put.

### Beside a board

- **LIB-15** Given a board open to who arranges it, then a button beside the
  layers', ⇧I and the palette open the library on the left, in the place of the
  layers, which come back as it closes. A picture lands where it is let go,
  whatever stands there, in the section that holds that place: dragged from the
  library, or taken by its button, which leaves it in the hand, following the
  pointer, until the next press on the board; Escape takes it back. By its button
  from the keyboard, where no place is said, it goes with the others in
  "References" (LIB-13), and so it does while a sentence is being written, which it
  goes with. One on the page already is shown instead (LIB-14).
- **LIB-16** Given the library beside a board, then "For this board" asks it
  with the board's own words until others are typed, "All" asks for everything,
  and "Yours" shows the images of the board's project. What a screen is for (a
  landing page, a dashboard, a sign-in, settings…), 3D, and a computer or a phone
  narrow either of the first two. Nothing
  is written over a picture: its site and its link show under the pointer,
  where the keyboard is, and once it is opened. On a phone it is a sheet to
  look through, and puts nothing on a board (BRD-09).

### The library's page

- **LIB-20** Given "Library" in the sidebar, then the references open on a page of
  their own, whole, with nothing written over them at rest: under the pointer,
  the site's name, "Open" and "Start from this". Words, a type, a device and a
  colour ask it at once, a type no reference shows is not offered, and the address holds them all: a link to it shows
  the same. As the wall goes up, what it is asked by stays at the top, with a
  small field in it.
- **LIB-21** Given a change of what is asked, then the pictures that stay go to
  their new place and the others fade; at once for who asked for less motion.
- **LIB-22** Given one pressed, then it grows from its place over the whole window,
  in the light of its own picture, and the address names it: a link opens it. The
  left and right arrows go through what was found, Escape and Back return it to
  its place.
- **LIB-23** Given one opened, then whose it is and its link, what to keep of it,
  each part framed in the picture as it is pointed at, its colours, each copied by
  a press, its typefaces, and its recipe, folded (LIB-06, LIB-10).
- **LIB-24** Given one opened, then those most like it are under it, never another
  page of the same site.
- **LIB-25** Given "Start from this", for who may make a board, then the home opens
  with it attached, over the words already there (STA-29). Given "Put on a
  board", then the last boards they may change are offered, and it goes to the
  "References" of the first page of the one chosen (LIB-13, LIB-14).

### Where it is kept

- **LIB-09** Given a server that ships no library, then every search answers
  none, the agent is told so, and everything else works.

The catalogue and its pictures are a folder of this repository, versioned and
shipped with the API (`apps/api/library/`): it changes with a release and is
read whole, so a table would add a migration and an import for nothing.
The pictures leave by the screens' origin, not by `/api`, where nothing may be
cached. The open repository does not hold the folder: it keeps the pictures of
ours drawn for the start (`apps/web/src/components/references/library/`).

## Refusals

- What the library holds is not open: a search asks for a session or a link. A
  picture's address opens to whoever has it, as its site does.
- No address is read by our servers: the library is read from its own folder.

## Out of scope

References a person adds of their own (STA-06, STA-07, `../start/start.md`),
collections, and any change of the
catalogue from the product.

## Open questions

None.
