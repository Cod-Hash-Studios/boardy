import { type Bounds, enclosing, type Point } from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";
import type { BoardItem } from "../model/board-item";
import type { Editor } from "./editor";
import { takeIn, unitOf } from "./pick";
import { itemUnder } from "./select-tool";
import type { Cursor, Gesture, Pointer, Press, Tool } from "./tool";

/** In CSS pixels: the hand's trail keeps no two points closer. */
const STEP = 4;

/** Selects what a line drawn by hand goes round or over. */
export class LassoTool implements Tool {
  readonly id = "lasso";
  readonly letter = "q";
  readonly cursor: Cursor = { kind: "cross" };

  press(pointer: Pointer, editor: Editor): Press | null {
    if (pointer.button === 2) return null;
    if (!pointer.shift) editor.select([]);
    const before = editor.selection.ids;
    return {
      click: () => {
        const item = itemUnder(pointer, editor);
        if (item) takeIn(editor, editor.board.items(unitOf(editor.board, item, null).ids), before);
      },
      drag: (start) => lassoGesture(editor, start, before),
    };
  }
}

function lassoGesture(editor: Editor, start: Pointer, before: ReadonlySet<string>): Gesture {
  const { board } = editor;
  const trail: Point[] = [start.board];
  /** What the trail went over, which it never leaves: only its last side is looked at again. */
  const crossed = new Set<string>();
  return {
    scrolls: true,
    move({ board: at }) {
      const last = trail.at(-1) ?? at;
      const { zoom } = editor.camera;
      if (Math.hypot(at.x - last.x, at.y - last.y) * zoom >= STEP) {
        for (const item of board.near(boxOf([last, at]))) {
          if (crosses(board.geometry(item), last, at)) crossed.add(item.id);
        }
        trail.push(at);
      }
      const loop = Geometry.polygon(trail, true);
      const taken = board.near(loop.bounds).filter((item) => {
        if (board.isLocked(item)) return false;
        const over = crossed.has(item.id) || crosses(board.geometry(item), at, start.board);
        return over ? item.typeName !== "section" : isInside(item, editor, loop);
      });
      takeIn(editor, taken, before);
      editor.show({ hovered: Geometry.line(trail), box: null });
    },
  };
}

/** Whether what no side of the loop crosses is in it: then one point of it tells for all. */
function isInside(item: BoardItem, { board }: Editor, loop: Geometry): boolean {
  for (const [point] of board.geometry(item).sides()) return loop.distanceTo(point) === 0;
  return false;
}

function boxOf(points: readonly Point[]): Bounds {
  const box = enclosing(points.map(({ x, y }) => ({ x, y, w: 0, h: 0 })));
  return box ?? { x: 0, y: 0, w: 0, h: 0 };
}

/** Whether a line goes over the outline of a geometry. */
function crosses(geometry: Geometry, from: Point, to: Point): boolean {
  const line = boxOf([from, to]);
  for (const [a, b] of geometry.sides()) {
    if (Math.max(a.x, b.x) < line.x || Math.min(a.x, b.x) > line.x + line.w) continue;
    if (Math.max(a.y, b.y) < line.y || Math.min(a.y, b.y) > line.y + line.h) continue;
    const apart =
      side(a, b, from) * side(a, b, to) > 0 || side(from, to, a) * side(from, to, b) > 0;
    if (!apart) return true;
  }
  return false;
}

/** Which side of a line a point is on, by its sign. */
function side(from: Point, to: Point, { x, y }: Point): number {
  return (to.x - from.x) * (y - from.y) - (x - from.x) * (to.y - from.y);
}
