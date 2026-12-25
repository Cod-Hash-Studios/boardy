# 0040. The board has one engine, and no board is converted

- Status: accepted, supersedes 0028
- Date: 2026-12-23

## Context

The board was first drawn by a copy of Excalidraw 0.17.6, patched nineteen times, on a React 18 of its
own beside the app's React 19 (decision 0028). Decision 0037 gave it an engine of its own, and the two
stood side by side while one might have had to go back. Two engines are every gesture written twice,
every journey played twice, and a board that is not the same for everyone. The first was also 1.3 MB of
vendored files whose advisories no audit reads.

## Decision

`packages/canvas` is the board's one engine. The first leaves whole: its files, its patches and the
script that wrote them, its React, the address that opened it, the tests that held it.

- **No stored board is converted.** What the first engine wrote is read as it stands: a note made of a
  box and a text in one group, an arrow tied by its two ends, a line with a width of its own, a drawing
  in no section. It takes the newer form where a hand changes it, and there alone
  (`apps/web/tests/modules/boards/canvas/old-boards.test.ts`).
- **A drawing has one form in the page, the API's** (`BoardObject`). The page held it in the first
  engine's words, which the API's were turned into on every read and back on every write. The
  addresses its files are read at are the page's alone: no write sends one, and none counts as a
  change, since each read signs them again.
- **A canvas that cannot open says so in its place**, and offers to try again. No other engine is
  behind it: with no graphics card the same one draws on the browser's 2D canvas (decision 0037).
- **The wheel keeps the pace the owner set by hand** on the first one, against Figma's: the page goes
  1.8 times the wheel's own distance, a pinch doubles it every 45 units, a wheel turned with ⌘ grows it
  by e every 180, a notch held to 45.
- The hand-drawn and the code faces stay (`apps/web/public/fonts/`).

## Options considered

- **The first engine kept behind an address.** A way back for a week, and each change of the board
  made and tested in both for as long as it stands. The way back is a revert: nothing stored stops it.
- **The stored boards converted to the newer form.** One form to read, for a write over every board of
  every organization, which an older tab, an agent or a version looked at would bring back anyway.
- **One engine, the rows as they are** (chosen).

## Consequences

- The boards opened on the first engine lose its hand-drawn wobble, on purpose (decision 0036).
- `format`, which a batch says of the drawings it knows, stays in the API: a tab opened before this, or
  an agent, still says none, and loses nothing.
- The product carries no file of another's whose patches are its own to follow.
