---
status: building
prefix: PRJ
cells:
  "HOME · Project · Main":
    scenarios: [PRJ-01, PRJ-02, PRJ-03, PRJ-04, PRJ-05, PRJ-06, PRJ-07, PRJ-08, PRJ-09]
---

# A project's home

## Intent

An organization's projects, and in each its boards, shown as they really
are: a preview of each board's arrangement, so a person finds the board
they want by its look as much as by its name.

## Who may

Every member sees every project of the organization; a guest sees only what
was shared with them (Access). `owner`, `admin` and
`editor` create projects and boards; a guest whose share is `edit` creates
boards in the project shared.

## Rules and scenarios

- **PRJ-01** Given an organization with no project, when its home opens,
  then it asks what to make alone (STA-28), an empty folder waiting behind a word
  under its field; who may make none reads that none is there yet.
- **PRJ-02** Given "Nouveau projet", when they give a name and a logo (a
  mark and a colour), then the project is made and its home opens.
- **PRJ-03** Given a project, when they click its logo, or a linked agent
  changes it, then the logo changes for everyone on the project.
- **PRJ-04** Given a project, when they choose "New board", then a
  board is made in it and opens, empty, on its first page; a project with
  no board says so and offers the same.
- **PRJ-05** Given "Search a board", when they type, then the boards of
  the project whose name holds the words remain, at once; none, the page says so.
  They are listed the last changed first, one just made at the head.
- **PRJ-06** Given a `viewer` or a `commenter`, when the home opens, then
  there is no "Nouveau projet" and no "New board".
- **PRJ-07** Given a guest, when the home opens, then only the projects and
  boards shared with them are listed, with no way to create or share.
- **PRJ-08** Given a board's card, when they choose it, then the board
  opens; each card shows the three screens last written on it, a computer's
  across the card and a phone's beside it, how many it holds and its last
  change. With no screen drawn, its picture is the board's first page as the browser of someone who
  edits it last drew it, captured as they work and as they leave, never a
  drawing made to look like it; a board that changed with no one on it (an
  agent's writes) shows the page drawn from its layout, in the board's own
  colours, and its screens' images until someone opens it again.
- **PRJ-09** Given a project's home, then under its name stand its boards,
  the people on it, and the agents linked to it, whoever's they are: those
  opened on it or on a live board of it, and those opened on everything their
  person reaches, each while its person may open what it was opened on. A
  guest is told the same numbers: never a name, nor a board they do not see.
  They follow who joins, leaves or is shared with as it happens for who may
  hear of it, a member's coming and going for `owner` and `admin`, a share for
  `editor` too, and for anyone else when the page is next read.

## Refusals

- A project or a board past the organization's bounds: refused with the sentence that says so.

## Out of scope

- Moving a board from one project to another: `Later`.

## Built so far

Every rule above is built, but for PRJ-03 by a linked agent: it gives a logo's
colour as it makes a project, and no tool of its changes one after. What proves
each:

- PRJ-01, PRJ-02, PRJ-03 for a person, PRJ-06 and PRJ-07 by the API and end to end
  (`apps/api/tests/integration/modules/projects.test.ts`,
  `apps/web/e2e/projects.spec.ts`); PRJ-03 for everyone at once, viewers and
  guests of its boards included (`apps/api/tests/integration/modules/live.test.ts`).
- PRJ-09 by the API (`apps/api/tests/integration/modules/projects.test.ts`), and what makes
  its numbers read again (`packages/data/tests/keys.test.ts`).
- PRJ-04, PRJ-05 and PRJ-08 on screen
  (`apps/web/tests/modules/boards/boards.test.tsx`, `apps/web/e2e/boards.spec.ts`).
- PRJ-08's picture, the board's own canvas's (decision 0037), drawn aside with
  images of its own (`BoardRenderer.picture()`; the part shown:
  `apps/web/tests/modules/boards/canvas/page-area.test.ts`), and the page the
  worker draws where no browser was on it, in the same colours
  (`apps/api/tests/integration/modules/screens.test.ts`).

## Open questions

None.
