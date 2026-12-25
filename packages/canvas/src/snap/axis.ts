import type { Bounds, Point } from "../geometry/bounds";

/** What is said once for both ways: along `x`, across is `y`, and the reverse. */
export type Axis = "x" | "y";
export const AXES = ["x", "y"] as const;

/** What a box covers of an axis. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

export function across(axis: Axis): Axis {
  return axis === "x" ? "y" : "x";
}

export function spanOf({ x, y, w, h }: Bounds, axis: Axis): Span {
  return axis === "x" ? { from: x, to: x + w } : { from: y, to: y + h };
}

export function middle({ from, to }: Span): number {
  return (from + to) / 2;
}

export function pointAt(axis: Axis, along: number, aside: number): Point {
  return axis === "x" ? { x: along, y: aside } : { x: aside, y: along };
}

export function boxOver(axis: Axis, along: Span, aside: Span): Bounds {
  const { x, y } = pointAt(axis, along.from, aside.from);
  const { x: w, y: h } = pointAt(axis, along.to - along.from, aside.to - aside.from);
  return { x, y, w, h };
}

export function shifted({ x, y }: Point, axis: Axis, by: number): Point {
  return axis === "x" ? { x: x + by, y } : { x, y: y + by };
}
