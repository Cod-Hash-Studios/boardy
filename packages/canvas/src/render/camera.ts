import type { Bounds, Point } from "../geometry/bounds";

/** Where the board is looked at from: the board's point at the view's top left corner, and the zoom. */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/** The view, in CSS pixels, and how many of the device's pixels one of them holds. */
export interface ViewSize {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

export const MIN_ZOOM = 0.01;
export const MAX_ZOOM = 30;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function toView(camera: Camera, point: Point): Point {
  return { x: (point.x - camera.x) * camera.zoom, y: (point.y - camera.y) * camera.zoom };
}

export function toBoard(camera: Camera, point: Point): Point {
  return { x: point.x / camera.zoom + camera.x, y: point.y / camera.zoom + camera.y };
}

/** The camera at another zoom, the board's point under `anchor` (in the view) staying under it. */
export function zoomAt(camera: Camera, anchor: Point, zoom: number): Camera {
  const next = clampZoom(zoom);
  const held = toBoard(camera, anchor);
  return { x: held.x - anchor.x / next, y: held.y - anchor.y / next, zoom: next };
}

/**
 * Where the board's own zero stands in the view, on a whole device pixel. The live pages are laid
 * from it too, or they would be a part of a pixel away from the holes they show through.
 */
export function originOf({ x, y, zoom }: Camera, { dpr }: ViewSize): Point {
  return { x: Math.round(-x * zoom * dpr) / dpr, y: Math.round(-y * zoom * dpr) / dpr };
}

/** What the view shows of the board, widened on each side by `margin` CSS pixels. */
export function shownBounds(camera: Camera, size: ViewSize, margin = 0): Bounds {
  return {
    x: camera.x - margin / camera.zoom,
    y: camera.y - margin / camera.zoom,
    w: (size.width + 2 * margin) / camera.zoom,
    h: (size.height + 2 * margin) / camera.zoom,
  };
}
