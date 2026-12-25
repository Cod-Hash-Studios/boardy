import type { BoardItem, BoardObject } from "@app/canvas/model/board-item";
import { isLine } from "@app/canvas/model/board-item";
import { widthOf } from "@app/canvas/shapes/line-width";
import { SIZE } from "@app/canvas/shapes/words";
import type { DrawingStyle, ObjectStyle } from "./board-controls";

/** What the panel sets, on the editor's records: a field at its default is not named there. */

const kept = <T extends string | number, P extends T>(value: T, plain: P) =>
  value === plain ? undefined : (value as Exclude<T, P>);

/** An object in the look chosen, each field absent left as it is; one with no such look, as it is. */
export function styled(item: BoardObject, style: ObjectStyle): BoardObject {
  const { width, dash, fill, round, head, tail, route, font, size, align } = style;
  let next = { ...item };
  if (width !== undefined && (next.kind === "shape" || isLine(next)))
    next = { ...next, width: undefined, unit: undefined, ...widthOf(width) };
  if (dash !== undefined && (next.kind === "shape" || next.kind === "arrow"))
    next = { ...next, dash: kept(dash, "solid") };
  if (next.kind === "arrow") {
    if (head !== undefined) next = { ...next, head: kept(head, "arrow") };
    if (tail !== undefined) next = { ...next, tail: kept(tail, "none") };
    if (route !== undefined) next = { ...next, route: kept(route, "straight") };
  }
  if (next.kind === "shape") {
    if (fill !== undefined) next = { ...next, fill: fill ?? undefined };
    if (round !== undefined && next.shape !== "ellipse")
      next = { ...next, round: round || undefined };
    // Its words' look goes to words it has: one with none would show it at the first it is given.
    if (next.text) {
      if (font !== undefined) next = { ...next, font: kept(font, "plain") };
      if (size !== undefined) next = { ...next, size: kept(size, SIZE) };
      if (align !== undefined) next = { ...next, align: kept(align, "center") };
    }
  }
  if (next.kind === "note") {
    if (font !== undefined) next = { ...next, font: kept(font, "plain") };
    if (size !== undefined) {
      // The room of its words goes with their size.
      const by = size / (next.size ?? SIZE);
      next = { ...next, size: kept(size, SIZE), w: next.w * by, h: next.h * by };
    }
  }
  return named(next);
}

/** What is drawn next, as each tool takes it. */
export function lookOf(style: DrawingStyle) {
  const { color, width, dash, fill, round, head, tail, route, font, size } = style;
  const line = {
    color,
    ...(width === "auto" ? {} : { width: 1, ...widthOf(width) }),
    ...(dash === "solid" ? {} : { dash }),
  };
  return {
    line,
    stroke: { color, ...(width === "auto" ? {} : { width: 1, ...widthOf(width) }) },
    arrow: {
      ...line,
      ...(head === "none" ? { head } : {}),
      ...(tail === "none" ? {} : { tail }),
      ...(route === "straight" ? {} : { route }),
    },
    text: {
      color,
      ...(size === SIZE ? {} : { size }),
      ...(font === "plain" ? {} : { font }),
    },
    shape: { ...line, ...(fill ? { fill } : {}), ...(round ? { round: true as const } : {}) },
  };
}

/** A width, a height or both, from its top left corner (BRD-48); a text's are its words'. */
export function sized(item: BoardItem, size: { w?: number; h?: number }): BoardItem {
  if (item.typeName !== "object") return { ...item, ...size };
  if (item.kind === "note") return item;
  if (item.kind === "image" && item.w > 0 && item.h > 0) {
    const by = size.w === undefined ? (size.h ?? item.h) / item.h : size.w / item.w;
    return { ...item, w: item.w * by, h: item.h * by };
  }
  if (!isLine(item)) return { ...item, ...size };
  // What has no extent on a side has nothing to stretch along it.
  const w = item.w > 0 ? (size.w ?? item.w) : item.w;
  const h = item.h > 0 ? (size.h ?? item.h) : item.h;
  const [byX, byY] = [item.w > 0 ? w / item.w : 1, item.h > 0 ? h / item.h : 1];
  return { ...item, w, h, points: item.points.map(({ x, y }) => ({ x: x * byX, y: y * byY })) };
}

/** Without the fields that say nothing: two looks alike are then one record. */
function named<T extends BoardObject>(item: T): T {
  const said: Partial<T> = { ...item };
  for (const field in said) if (said[field] === undefined) delete said[field];
  return said as T;
}
