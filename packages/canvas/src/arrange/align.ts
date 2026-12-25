import { type Bounds, enclosing } from "../geometry/bounds";
import { type BoardItem, isLine } from "../model/board-item";
import { type Axis, middle, shifted, spanOf } from "../snap/axis";
import type { Editor } from "../tools/editor";
import { unitOf } from "../tools/pick";
import { movedBy } from "../tools/transform";

/** Lined up on a side or a middle, or spaced evenly. */
export type Arrangement =
  | "left"
  | "center"
  | "right"
  | "top"
  | "middle"
  | "bottom"
  | "spread-x"
  | "spread-y";

/** What goes as one: an item with all it holds, or a group. */
interface Unit {
  readonly items: readonly BoardItem[];
  readonly box: Bounds;
}

/**
 * Lines up what is selected, or spaces it evenly, in one step of the history. One thing alone is
 * lined up in the section that holds it.
 */
export function arrange(editor: Editor, how: Arrangement): void {
  const units = unitsOf(editor);
  const boxes = units.map(({ box }) => box);
  const ways = how === "spread-x" || how === "spread-y" ? spread(boxes, how) : aligned(how);
  const moved = units.flatMap(({ items }, at) => {
    const { axis, by } = ways[at] ?? { axis: "x", by: 0 };
    if (by === 0) return [];
    const held = editor.board.withHeld(items.map(({ id }) => id));
    return editor.board.items(held).map((item) => movedBy(item, shifted({ x: 0, y: 0 }, axis, by)));
  });
  if (moved.length > 0) editor.step(() => editor.write(moved));

  function aligned(side: Exclude<Arrangement, "spread-x" | "spread-y">): Way[] {
    const holder = editor.board.get(units[0]?.items[0]?.parentId ?? "");
    const frame = units.length === 1 ? holder : enclosing(boxes);
    if (!frame) return [];
    const axis = side === "left" || side === "center" || side === "right" ? "x" : "y";
    const about = spanOf(frame, axis);
    return boxes.map((box) => {
      const { from, to } = spanOf(box, axis);
      if (side === "left" || side === "top") return { axis, by: about.from - from };
      if (side === "right" || side === "bottom") return { axis, by: about.to - to };
      // Half a pixel would blur what is drawn there.
      return { axis, by: Math.round(middle(about) - (to - from) / 2) - from };
    });
  }
}

interface Way {
  readonly axis: Axis;
  readonly by: number;
}

/** The same gap between each and the next, from the first side to the last, which stay. */
function spread(boxes: readonly Bounds[], how: "spread-x" | "spread-y"): Way[] {
  const axis = how === "spread-x" ? "x" : "y";
  const spans = boxes.map((box) => spanOf(box, axis));
  if (spans.length < 3) return [];
  const start = Math.min(...spans.map(({ from }) => from));
  const end = Math.max(...spans.map(({ to }) => to));
  const taken = spans.reduce((sum, { from, to }) => sum + to - from, 0);
  const gap = (end - start - taken) / (spans.length - 1);
  const order = spans.map((_, at) => at);
  const place = (at: number) => middle(spans[at] ?? { from: 0, to: 0 });
  order.sort((a, b) => place(a) - place(b));
  const ways: Way[] = spans.map(() => ({ axis, by: 0 }));
  let next = start;
  for (const [rank, at] of order.entries()) {
    const { from, to } = spans[at] ?? { from: 0, to: 0 };
    const isLast = rank === order.length - 1;
    const landed = rank === 0 ? start : isLast ? end - (to - from) : Math.round(next);
    ways[at] = { axis, by: landed - from };
    next += to - from + gap;
  }
  return ways;
}

function unitsOf(editor: Editor): Unit[] {
  const { board, selection } = editor;
  const byUnit = new Map<string, BoardItem[]>();
  for (const item of editor.free()) {
    const { group } = unitOf(board, item, selection.entered);
    const unit = byUnit.get(group ?? item.id);
    if (unit) unit.push(item);
    else byUnit.set(group ?? item.id, [item]);
  }
  return [...byUnit.values()].flatMap((items) => {
    // An arrow bound to something goes where that goes.
    if (items.every(isBound)) return [];
    const box = board.boundsOf(items);
    return box ? { items, box } : [];
  });
}

function isBound(item: BoardItem): boolean {
  return isLine(item) && item.kind === "arrow" && (item.fromId ?? item.toId) !== null;
}
