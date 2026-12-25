# 0038. Each drawing has a browser of its own, and the long ones a lane of their own

- Status: accepted
- Date: 2026-12-23

## Context

The worker draws every screen's three images in headless Chromium, each written screen a job, three
at once. While agents wrote, a drawing took 10 to 39 seconds at the median in production, and 164
attempts failed in fourteen hours. Measured on four cores and 1,536 MB, the time and the failures had
five causes:

- one browser for all: it encodes on one thread and paints in one process, so a heavy page held the
  others, and closing it to stop a page that loops failed whatever was drawn beside it;
- each image encoded twice, a PNG then the same picture opened again as a WebP;
- a page captured before it had given a frame, which Chromium refuses at once ("Unable to capture
  screenshot"): beside a page that takes the processor, a load is over well before it is painted;
- a worker asleep until its next poll between two jobs of a second;
- a page that answers nothing tried up to six times, and large images drawn side by side past the
  memory, where the kernel kills a browser.

## Decision

- **A browser a drawing**, started for it and closed with it. Its three images are three pages opened
  at their own scale, captured straight as lossless WebPs, each once the page has given a frame.
- **Two queues.** A screen is first a quick drawing: past five seconds of loading and capturing, or
  625 MB for a page, it gives up its place and goes to `screens.draw-slow-image`, worked one at a
  time, ninety seconds at most. A page that answers nothing is given up on there, once, until its
  next write or its images'.
- **The memory is counted, not the pages**: a page enters a room of 1,250 MB by what its size takes,
  first come first in, and gives it back once closed.
- **An init, `tini`, runs the worker**: each closed browser leaves two dead processes, which Bun never
  buries, and a container has only so many.
- **A failure says nothing of the page**: Playwright's words name its address, which opens its board,
  and a script's are its own. What Chromium says of itself is kept.
- **A job written wakes its worker** (Postgres's `NOTIFY`), which looks for the next as soon as one ends.

No bound was raised: three quick drawings at once, as before, a slow one beside them.

## Options considered

- **One browser, replaced when a page hangs.** Its neighbours fail with it, or wait for it to empty.
- **A few browsers kept warm.** They save some 80 ms a drawing, and a page's memory, its crash or its
  loop outlives it, to be watched and recycled.
- **One page rescaled for the three images.** A 3D canvas keeps the scale it was made for: its large
  image is no longer the same.
- **The small image first, the large one later.** The first picture would show in some two seconds
  (an estimate) instead of four, at the price of a screen drawn in two states that the board and its agents read.
  Left until the wait is felt.
- **More drawings at once.** It takes the processor from the requests on a shared server.

## Consequences

Twenty simple screens written at once, four cores and 1,536 MB, medians in seconds:

| Among them | Drawing, before | after | Written to shown, before | after | Failed attempts, before | after |
|---|---|---|---|---|---|---|
| nothing else | 1.9 | 1.2 | 9.7 | 4.3 | 0 | 0 |
| an animated 3D page | 2.2 | 1.2 | 13.9 | 4.9 | 0 | 0 |
| a page that loops | 1.7 | 1.1 | 9.7 | 4.9 | 0 | 0 |
| three 3D pages and three of 10,700 px (ten simple) | 3.0 | 1.7 | 44.4 | 12.3 | 5, a browser killed | 0 |
| ten landings of 3,340 px, alone | 7.2 | 3.0 | 15.0 | 7.6 | 0 | 0 |

- The images are the same, pixel for pixel: 36 of 36 compared, animated pages, canvases and 3D models
  among them.
- From written to shown is bound by the processor: a screen's three images take 0.9 s of a core, so
  twenty take four cores some 4.6 s.
- A page long to draw is opened twice, its quick look lost: five seconds of one place in three. The 3D
  page among the twenty shows in 16 to 20 s, 18 before; once in four, its memory full, in 44.
- The largest page there is, 40 million pixels, takes 900 MB: beside it a simple screen goes one at a
  time, and a landing waits for it, fifty seconds at most.
- Rolled back to the release before, the jobs of the slow queue wait for the next one: their screens
  are drawn at their next write.
- An export's PDF, laid out from many pictures, is counted as one page: its memory is not known before.
- A line says what each drawing spent waiting, loading and capturing, its screen's size and its
  board's id, never its name nor its address.
- Held by `screens-drawings-load.test.ts`: twenty screens at once, a 3D page and one that loops in
  their middle, no attempt failed. That a page is captured after its first frame, that a forced close
  leaves its neighbours and that no browser stays on the machine: `headless-browser.test.ts`.
