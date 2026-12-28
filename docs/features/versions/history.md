---
status: building
prefix: HIS
cells:
  "BOARD · History · Main":
    scenarios: [HIS-01, HIS-02, HIS-03, HIS-04, HIS-05, HIS-06, HIS-07, HIS-08, HIS-09]
---

# The history

## Intent

Every state the board went through, so an agent's pass is undone in one
move and nothing anyone did is ever lost (Versions).

## Who may

Whoever may `edit` the board restores and names; whoever may `comment` marks
a delivery, a person alone; whoever may `view` looks.
An agent's link restores with what it is allowed one by one (AGT-05):
arranging alone gives back places, names and pages; what the restore takes off
the board asks for `delete`, a screen or a part it brings back or whose file it
changes for `write_screens`. A link without it is refused, the board left as it is.

## Rules and scenarios

- **HIS-01** Given the history, then it lists the versions newest first:
  each agent pass, the changes by hand once 30 minutes pass without one,
  the named ones, the restores. An agent's pass begins at its link's first
  write and is over at a person's change, another agent's write, or five
  minutes with no write of its link; what was changed by hand before it
  began, a screen's words retouched on the board (BRD-50) included, is kept
  first, and so is any screen or part no living version holds (a board just
  copied, one whose last version expired), so restoring that version undoes
  the pass alone (AGT-09). A pass under way is said above the versions, with its agent's
  name, until it is over. An open history is read again whenever the board
  changes and once a pass's five minutes have passed, so the pass that just
  closed is listed without closing the history.
  The versions stand under their day, in the app's time zone: today,
  yesterday, then each day by its date, its year added once it is another
  year's. A version of today says how long ago it was kept; an older one,
  its hour. A pass's is of its last write, however late someone looks.
- **HIS-02** Given a version chosen, then the board shows it read-only, the
  screens changed since outlined.
- **HIS-03** Given "Name the current version", then the current
  state is kept as a named version, kept as long as the board.
- **HIS-04** Given "Restore this version", then the current state is
  first kept as a version, then the whole board returns to the chosen one;
  what the restore removes goes to the archives, and what it brings back
  leaves them (Versions). Nothing is lost by it:
  - a screen added since to a page, a zone or a section that comes back from
    the archives waits there under its own entry;
  - a zone or a section the version lacks is removed, the version made first
    keeping it, unless one it holds waits in the archives: it then goes there
    too, whole. One already in the archives keeps all it holds;
  - what was drawn since on a page that comes back from the archives stays on
    it: no version holds it;
  - each screen takes back the path it had, though two exchanged theirs since;
  - the board's parts come back as the version holds them, one made since
    staying.
- **HIS-05** Given "Back to today", then the board shows its
  current state again, nothing changed.
- **HIS-06** Given a person who may not edit, then there is no "Restore"
  and no name to give.
- **HIS-07** Given automatic versions older than 30 days, then they are no
  longer listed; named ones stay.
- **HIS-08** Given the board, a section or a screen marked delivered, then
  the current state is kept as a version saying which. It also keeps what each
  screen was when *it* was last delivered: its file, its parts, the sheet. A
  delivery replaces that of its own screens and carries the others on, so the
  newest is kept as long as the board, and one it carried on leaves after 30
  days. The sheets and the parts it carries weigh 4 MB together at most, a
  sheet counted for 50 kB at least: past them, the oldest is forgotten and its
  screens are told as never delivered. A delivery
  names what its person had read: written since, by anyone, it is
  refused (412) and nothing is marked. A screen deleted for good is in
  no delivery any more. What is told of it: DSG-18
  (`docs/features/design/design-system.md`).
- **HIS-09** Given a version, then its pages are played as they were (PRO-29):
  each screen with the file and the parts it had, its links and its states.
  What no version keeps is as it is now: the sheet, the assets, the fonts, and
  the screen the prototype starts at. A screen is also followed through the
  newest 30 versions, each saying whether its file is another than in the one
  before; a part changed alone is not told.

## Refusals

- A restore that would pass the organization's bounds: refused with its
  sentence.

## Out of scope

- The variables sheet and the assets: they are the project's, and restoring one
  board changes no other. The sheet keeps what its last other writer left
  (`docs/features/agents/agent-links.md`, "The connector", `read`).
- Undoing one agent pass alone, keeping what came after it: `Later`.
- An agent saying itself that its pass is over: `Later`. One left idle is
  listed once someone looks.

## Open questions

None.
