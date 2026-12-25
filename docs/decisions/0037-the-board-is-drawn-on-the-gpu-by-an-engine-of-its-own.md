# 0037. The board is drawn on the GPU, by an engine of its own

- Status: accepted
- Date: 2026-12-23

## Context

The board ran a patched Excalidraw 0.17.6, which draws on a 2D canvas: the whole view is painted
again, on the main thread, each time it moves. The bars the product holds are a
frame's main thread under 4 ms at 1,000 screens, 60 images a second at 5,000, and no blurred image
during a gesture on a screen already seen. A 2D canvas pays for each screen in view at each frame, so
it moves away from them as a board grows.

## Decision

`packages/canvas` is a board engine of the product's own, drawn by PixiJS 8: WebGPU first, then WebGL,
then, with no GPU at all, the browser's 2D canvas; the next one is taken when one does not start or is
lost twice within a minute. It knows neither React, nor the API, nor its types: the app hands it plain
values, and it draws them.

- The camera moves a matrix. All the board holds is one pile, a render group whose order is the one
  the hands press in, and the titles another over it, so a pan changes no sprite. The pile is drawn by
  parts of at most 256 things, each a render group: a change makes its own part again alone.
- A drawn object's line and fill are triangles, their edges softened over one device pixel, cut again
  only when the zoom has doubled or halved, and only in view. Its words and a placed image are cut
  into tiles, as a screen's image is, in the same sheets.
- A screen's image is cut into tiles at levels of a power of two, held in fourteen sheets of
  2048 by 2048 (224 MB) at most: with the frames' box and the shade lines are drawn from, the sixteen
  textures one draw can read on every GPU. What the view does not need gives way, the longest unneeded first.
- Tiles are read, decoded and cut in a worker, then written straight to their place in the sheet by
  the backend's own call. PixiJS would upload a sheet whole for each tile.
- With no GPU, PixiJS's own 2D renderer draws the same layers from the same values, under the same
  hands. Two things alone have a way of their own there: a drawing's triangles are filled as one path,
  and a sheet is a canvas.
- A lost GPU, a changed font and a changed pixel density take the one road the first opening takes: a
  new stage, on a new canvas, from what the renderer keeps.

## Options considered

- **PixiJS 8.** Both backends behind one scene, batching that keeps a sprite's change to four corners,
  a maintained text renderer. It weighs on the bundle, and the sheets go around its upload path, so
  an upgrade is read against `sheet-textures.ts` and `gpu.ts`.
- **A renderer written on WebGPU and WebGL.** Lighter and exactly ours, but two backends, their text
  and their losses are ours to maintain, for a frame PixiJS already draws within the bar.
- **Excalidraw kept for a machine with no GPU.** An engine whole, its patches and its React 18, for
  the few who have none, on whose boards the two would drift apart.
- **PixiJS's own recovery of a lost context.** It gives back what it holds a copy of. The sheets have
  none, so a second road would be needed beside it.
- **Mipmapped images, whole.** One texture a screen, a third more memory, and a draw for each sixteen
  screens.

## Consequences

- The board's drawing no longer grows with what a pan shows.
- An image is drawn from between one and two texels per pixel, so the sharp one is another level: it
  is asked for as the zoom crosses a power of two, and the last one stays until it is there.
- Titles are bitmap glyphs, laid one by one: a script that joins its letters (Arabic, the Indic ones)
  is drawn unjoined.
- The page's policy must let a worker of its own origin start (`worker-src 'self'`).
- The app starts the worker, whose code cuts the tiles, so it can keep each picture it read on the
  machine, and read it from there at the next visit.
- With no GPU a frame costs what the view holds: the board is all there, and holds none of the bars
  above.
- It is the canvas of every board, and the only one (decision 0040).
