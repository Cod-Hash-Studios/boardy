import type { Rect } from "./changes";

/** A screen as the layer lays it. */
export type ScreenBox = Rect & { readonly id: string };

/** A point of the window. */
export interface Place {
  clientX: number;
  clientY: number;
}

export const isAt = (at: Rect, e: Rect) =>
  at.x === e.x && at.y === e.y && at.w === e.w && at.h === e.h;

export const holds = (e: Rect, { x, y }: { x: number; y: number }) =>
  x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h;

export const covers = ({ x, y, width: w, height: h }: DOMRect, at: Place) =>
  holds({ x, y, w, h }, { x: at.clientX, y: at.clientY });

export function place(box: HTMLDivElement, e: Rect): void {
  const s = box.style;
  s.left = `${e.x}px`;
  s.top = `${e.y}px`;
  s.width = `${e.w}px`;
  s.height = `${e.h}px`;
}
