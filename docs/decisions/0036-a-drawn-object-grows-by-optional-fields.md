# 0036. A drawn object grows by optional fields, its plain text always there

- Status: accepted
- Date: 2026-12-23

## Context

The board's engine (decision 0037) needs what the stored object
(`boardObjectSchema`) could not say: a rotation, a bent arrow, formatted words, a
label. The API, the agents' `draw` and the tabs already open read the same rows.

## Decision

`boardObjectSchema` gains optional fields. Absent, each means what is drawn today,
so no row is rewritten.

| Field | On | Value |
|---|---|---|
| `angle` | all but an arrow and a freehand line | degrees, clockwise, about the middle, over -180 to 180; `x, y, w, h` stay those of the object unturned |
| `route` | arrow | `"elbow"` or `"curve"`; absent, straight. `points` keep the bends a person placed, the engine finds the rest |
| `tail` | arrow | `"arrow"`: a head at its start too |
| `label` | arrow | `{ text, marks?, at }`, `at` from 0 to 1 along it, 0.5 absent |
| `text`, `size`, `font`, `align` | shape | its words, inside it; `align` is `"start"`, `"center"` or `"end"` |
| `pressures` | freehand line | how hard it was pressed at each of its `points`, one for each, from 0 to 1; absent, its speed tells it (BRD-65) |
| `marks` | wherever there is a `text` | `[{ from, to, bold?, italic?, strike?, code?, link? }]` |

- **`text` is always the plain words**, and `marks` point into it, in UTF-16
  units, sorted and never overlapping: a search, an agent and an old reader need
  nothing else. A `link` is `https:` or `mailto:`.
- Words with no colour of their own take the ink that reads on their shape
  (BRD-42).
- A note made of a box and its text in one group stays valid. The engine writes
  the new form for new ones and converts none.
- **An older tab loses nothing.** It does not know a field, and would drop it by
  redrawing the object. A redraw says the format it knows (`format: 2`); for one
  that says none, the API keeps the stored fields of this table as they are. A
  line's `pressures` are younger than `format: 2`: they stay whatever is said,
  while the line has as many points. The API ships first.
- `draw` takes the same names and values, and answers the ones accepted when it
  refuses one.

## Options considered

- **A second version of the format, with a migration.** Clean, and two formats to
  read while a tab opened before it stands.
- **HTML, or a tree of an editor's own, for formatted words.** One to clean on each
  read, the other tied to an editor not chosen yet.
- **Optional fields** (chosen).

## Consequences

- Undo, copies, history and exports carry the fields with no change of theirs.
- An elbow arrow's path is computed, not stored: two versions of the engine may
  draw it differently.
- A line is drawn as it is, with no hand-drawn wobble, on purpose: the wobble was
  the look of the engine before (decision 0040), not something anyone drew. The rest
  is kept: how far a head opens, how a corner is rounded, a section's name on its
  colour.
