import { type Bounds, enclosing, middleOf, type Point } from "../geometry/bounds";
import { turned } from "../geometry/geometry";
import { angleOf, type BoardItem, isLine } from "../model/board-item";
import type { Resized } from "./grips";
import { radians } from "./outline";

export function movedBy(item: BoardItem, { x, y }: Point): BoardItem {
  return { ...item, x: item.x + x, y: item.y + y };
}

/**
 * An item of a selection whose box went from `from` to `to`. A text keeps its size, which is its
 * words'.
 */
export function stretched(
  item: BoardItem,
  from: Bounds,
  { box: to, flipX, flipY }: Resized,
): BoardItem {
  // Multiplied, then divided: what fills the box fills it to the last digit.
  const across = (length: number) => (from.w === 0 ? length : (length * to.w) / from.w);
  const down = (length: number) => (from.h === 0 ? length : (length * to.h) / from.h);
  const place = ({ x, y }: Point): Point => ({
    x: flipX ? to.x + to.w - across(x - from.x) : to.x + across(x - from.x),
    y: flipY ? to.y + to.h - down(y - from.y) : to.y + down(y - from.y),
  });
  const size = { w: across(item.w), h: down(item.h) };
  if (isLine(item)) {
    const points = item.points.map(({ x, y }) => ({
      x: across(x) * (flipX ? -1 : 1),
      y: down(y) * (flipY ? -1 : 1),
    }));
    return { ...item, ...place(item), ...size, points };
  }
  const { w, h } = item.typeName === "object" && item.kind === "note" ? item : size;
  const middle = place(middleOf(item));
  return { ...item, x: middle.x - w / 2, y: middle.y - h / 2, w, h };
}

/** An object turned by an angle in degrees, clockwise, about a point. */
export function turnedBy(item: BoardItem, degrees: number, about: Point): BoardItem {
  if (item.typeName !== "object" || degrees === 0) return item;
  const by = radians(degrees);
  if (isLine(item)) {
    const [start = item] = turned([item], by, about);
    const points = turned(item.points, by, { x: 0, y: 0 });
    const box = enclosing(points.map(({ x, y }) => ({ x, y, w: 0, h: 0 })));
    return { ...item, x: start.x, y: start.y, w: box?.w ?? 0, h: box?.h ?? 0, points };
  }
  const was = middleOf(item);
  const [middle = was] = turned([was], by, about);
  const { angle: _, ...flat } = item;
  const angle = normal(angleOf(item) + degrees);
  const place = { x: item.x + middle.x - was.x, y: item.y + middle.y - was.y };
  return angle === 0 ? { ...flat, ...place } : { ...item, ...place, angle };
}

/** To a tenth of a degree, over -180 to 180. */
function normal(degrees: number): number {
  const angle = (((Math.round(degrees * 10) / 10) % 360) + 360) % 360;
  return Math.round((angle > 180 ? angle - 360 : angle) * 10) / 10;
}
