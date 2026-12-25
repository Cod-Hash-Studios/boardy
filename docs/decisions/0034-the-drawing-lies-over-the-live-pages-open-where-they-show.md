# 0034. The drawing lies over the live pages, open where they show

- Status: accepted
- Date: 2026-12-23

## Context

A live page is a frame laid over the canvas, so it hides what is drawn above its
screen. The page can be cut where a filled object lies over it, not for an arrow
or an unfilled shape: cut by its box, the page would show its still all over what
the outline frames. Those two would stay hidden behind the page.

## Decision

One canvas lies over the live pages, transparent where they show. Bottom first,
each frame draws the grounds and the stills; opens a hole (a clear) over each live
page that is shown; draws again the screens that lie over it; then every object,
always above the screens.

- **The hole opens with the page.** Until the page said it has painted, its still is
  drawn in its place and the objects over it, so an arrow or an unfilled shape
  shows the same before, during and after.
- **The pointer.** The canvas takes none. Over the live pages, each object that
  lies there has an invisible outline of its own geometry, which takes the press:
  an arrow and an unfilled shape on their line, 12 px wide on the display, a
  filled one whole. Inside an unfilled shape, the press is the page's.
- **The keyboard and a screen reader** enter a page only while a person's hand is in
  it: the pointer over it, an element of it selected or typed in, the screen used in
  place. Any other page is `inert`, a board showing dozens, each with its own links.
- **A screen used in place** or run for real keeps the pointer whole.
- Objects keep one order, `drawOrder()`, for the drawing and for the press.

## Options considered

- **Cut the page along the arrow.** The page then shows its still under the line,
  and a clip of many points costs at each frame of a gesture.
- **A second canvas for the objects.** Right too, and a second surface to keep in
  step and in memory, twice the size of the window on a dense display.
- **One canvas, open where pages show** (chosen).

## Consequences

- Tried in a headless Chromium on 2026-12-23, a sandboxed page under a canvas:
  the arrow and the outline were drawn whether the page was shown or not, each
  took its own press, and the inside of the outline reached the page.
- Not proven: Safari and Firefox, and what a transparent canvas the size of the
  window costs over ten live pages.
