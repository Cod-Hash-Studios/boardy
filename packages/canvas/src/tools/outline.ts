import { middleOf, type Point } from "../geometry/bounds";
import { Geometry, turned } from "../geometry/geometry";
import { angleOf, type BoardItem, isLine } from "../model/board-item";

/** What an object of some kind is outlined by, where its box or its points do not say; else null. */
export type Outline = (item: BoardItem) => Geometry | null;

export function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Where an item is, by its box or its points. `whole`, its inside is a part of it even unfilled. */
export function outlineOf(item: BoardItem, whole = false): Geometry {
  if (isLine(item)) {
    return Geometry.line(item.points.map(({ x, y }) => ({ x: item.x + x, y: item.y + y })));
  }
  const angle = radians(angleOf(item));
  if (item.typeName !== "object" || item.kind !== "shape") {
    return Geometry.rectangle(item, true, angle);
  }
  const filled = whole || item.fill !== undefined;
  if (item.shape === "rectangle") return Geometry.rectangle(item, filled, angle);
  if (item.shape === "ellipse") return Geometry.ellipse(item, filled, angle);
  const middle = middleOf(item);
  const tips: Point[] = [
    { x: middle.x, y: item.y },
    { x: item.x + item.w, y: middle.y },
    { x: middle.x, y: item.y + item.h },
    { x: item.x, y: middle.y },
  ];
  return Geometry.polygon(turned(tips, angle, middle), filled);
}
