import { middleOf, type Point } from "../geometry/bounds";
import { Geometry, turned } from "../geometry/geometry";
import { angleOf, type BoardItem } from "../model/board-item";
import { outlineOf, radians } from "../tools/outline";

/** The part of a side a rounded corner takes, and the most it takes of a rectangle's, in pixels. */
const ROUNDED = 0.25;
const MOST = 32;
/** How far a corner's points may leave its curve, in board pixels. */
const FLATNESS = 0.1;

/** A shape whose corners are rounded; `null` leaves any other item to `outlineOf()`. */
export function shapeOutline(item: BoardItem): Geometry | null {
  if (item.typeName !== "object" || item.kind !== "shape") return null;
  if (!item.round || item.shape === "ellipse" || item.w === 0 || item.h === 0) return null;
  const most =
    item.shape === "rectangle" ? Math.min(MOST, ROUNDED * Math.min(item.w, item.h)) : null;
  const corners = [...outlineOf({ ...item, angle: 0 }).sides()].map(([from]) => from);
  const points = corners.flatMap((corner, at) => {
    const before = corners.at(at - 1) ?? corner;
    const after = corners[(at + 1) % corners.length] ?? corner;
    // As the boards drawn so far have them: a diamond's keep closer to its corners.
    const power = item.shape === "diamond" ? 3 : 2;
    return bent(toward(corner, before, most), corner, toward(corner, after, most), power);
  });
  const whole = turned(points, radians(angleOf(item)), middleOf(item));
  return Geometry.polygon(whole, item.fill !== undefined);
}

/** From a corner along a side: `most` pixels, or a part of the side. */
function toward(corner: Point, end: Point, most: number | null): Point {
  const x = end.x - corner.x;
  const y = end.y - corner.y;
  const part = most === null ? ROUNDED : most / Math.hypot(x, y);
  return { x: corner.x + x * part, y: corner.y + y * part };
}

/** The curve from a point to another that a corner pulls, the more so the higher its power. */
function bent(from: Point, corner: Point, to: Point, power: 2 | 3): Point[] {
  const pull = Math.hypot(from.x - 2 * corner.x + to.x, from.y - 2 * corner.y + to.y);
  const count = Math.max(1, Math.ceil(Math.sqrt(pull / (4 * FLATNESS))));
  return Array.from({ length: count + 1 }, (_, step) => {
    const t = step / count;
    const [a, c] = [(1 - t) ** power, t ** power];
    const b = 1 - a - c;
    return {
      x: a * from.x + b * corner.x + c * to.x,
      y: a * from.y + b * corner.y + c * to.y,
    };
  });
}
