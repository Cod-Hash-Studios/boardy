import { type Camera, clampZoom, MIN_ZOOM } from "@app/canvas/render/camera";
import type { Rect } from "./changes";

/**
 * The room the shell's bars leave over the canvas, in pixels: the header's bar and a zone's pill,
 * drawn above the zone, at the top; the tool bar at the bottom.
 */
export const FIT_INSET = { top: 96, right: 32, bottom: 80, left: 32 } as const;

/**
 * The zoom at which another's view (`w` by `h` of the page) shows whole in this one, whatever the
 * two windows' shapes: what following someone sets (BRD-44).
 */
export function zoomToShow(
  view: { w: number; h: number },
  window: { width: number; height: number },
): number {
  return clampZoom(
    Math.min(window.width / Math.max(1, view.w), window.height / Math.max(1, view.h)),
  );
}

/**
 * The camera that shows `box` whole in that room, centred there, never larger than it is; `aside`, the
 * pixels something else covers at its right.
 */
export function fitView(
  { x, y, w, h }: Readonly<Rect>,
  view: { width: number; height: number },
  aside = 0,
): Camera {
  const roomW = Math.max(1, view.width - aside - FIT_INSET.left - FIT_INSET.right);
  const roomH = Math.max(1, view.height - FIT_INSET.top - FIT_INSET.bottom);
  const zoom = Math.max(MIN_ZOOM, Math.min(1, roomW / Math.max(1, w), roomH / Math.max(1, h)));
  return {
    x: x + w / 2 - (FIT_INSET.left + roomW / 2) / zoom,
    y: y + h / 2 - (FIT_INSET.top + roomH / 2) / zoom,
    zoom,
  };
}
