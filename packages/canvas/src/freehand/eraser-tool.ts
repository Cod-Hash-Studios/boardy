import { grown, overlaps, type Point } from "../geometry/bounds";
import { Geometry } from "../geometry/geometry";
import type { BoardItem } from "../model/board-item";
import type { Editor } from "../tools/editor";
import { slackAt } from "../tools/pick";
import type { Cursor, Gesture, Pointer, Press, Tool } from "../tools/tool";

/**
 * Removes what is drawn, and stays in hand: by a click what lies on top, by a drag each line it goes
 * over. What a release would remove is outlined until then. A screen, a section, a picture or a
 * locked item is never its to take, but for a picture grouped with what is.
 */
export class EraserTool implements Tool {
  readonly id = "eraser";
  readonly letter = "e";
  readonly cursor: Cursor = { kind: "cross" };
  /** What was last under the pointer, outlined once for as long as it stays there. */
  #hovered: { readonly item: BoardItem; readonly outline: Geometry } | null = null;

  press(pointer: Pointer, editor: Editor): Press | null {
    if (pointer.button === 2) return null;
    editor.select([]);
    return {
      click: ({ board }) => {
        const item = topAt(board, editor);
        if (item) editor.remove(goingWith(item, editor).map(({ id }) => id));
      },
      drag: (start) => eraseGesture(editor, start),
    };
  }

  hover({ board }: Pointer, editor: Editor): void {
    editor.point(this.cursor);
    const item = topAt(board, editor);
    if (!item) this.#hovered = null;
    else if (item !== this.#hovered?.item) {
      this.#hovered = { item, outline: outlined(goingWith(item, editor), editor) };
    }
    editor.show(this.#hovered ? { hovered: this.#hovered.outline } : {});
  }

  leave(): void {
    this.#hovered = null;
  }
}

function eraseGesture(editor: Editor, start: Pointer): Gesture {
  const doomed = new Map<string, BoardItem>();
  let last = start.board;
  let shown = {};
  return {
    scrolls: true,
    move({ board: at }) {
      const known = doomed.size;
      for (const item of reachable([last, at], editor)) {
        if (doomed.has(item.id) || !meets(editor, item, last, at)) continue;
        for (const one of goingWith(item, editor)) doomed.set(one.id, one);
      }
      last = at;
      if (doomed.size > known) shown = { hovered: outlined([...doomed.values()], editor) };
      editor.show(shown);
    },
    end: () => editor.remove(doomed.keys()),
  };
}

/** The item a click takes: the top one under it, inside a filled one too. */
function topAt(point: Point, editor: Editor): BoardItem | null {
  const { board } = editor;
  let top: BoardItem | null = null;
  for (const item of reachable([point], editor)) {
    if (board.geometry(item).distanceTo(point) > reachOf(item, editor)) continue;
    if (!top || board.compare(item, top) > 0) top = item;
  }
  return top;
}

/** What may be erased about these points. */
function reachable(points: readonly Point[], editor: Editor): BoardItem[] {
  const about = grown(Geometry.line(points).bounds, slackAt(editor));
  return editor.board.near(about).filter((item) => {
    const drawn = item.typeName === "object" && item.kind !== "image";
    return drawn && !editor.board.isLocked(item);
  });
}

/** An item, or the whole of the group it is in: a note is a box and its words. */
function goingWith(item: BoardItem, { board }: Editor): BoardItem[] {
  const group = item.group?.at(-1);
  if (group === undefined) return [item];
  return board
    .items(board.groupOf(group))
    .filter((one) => one.typeName === "object" && !board.isLocked(one));
}

function outlined(items: readonly BoardItem[], { board }: Editor): Geometry {
  return Geometry.group(items.map((item) => board.geometry(item)));
}

/** How far from the middle of its line an item is touched. */
function reachOf(item: BoardItem, editor: Editor): number {
  return slackAt(editor) + editor.board.halfWidthOf(item);
}

/**
 * Whether a drag from a point to another goes over a line of an item. Never by its inside alone: what
 * is drawn on a filled card is erased without the card.
 */
function meets(editor: Editor, item: BoardItem, from: Point, to: Point): boolean {
  const geometry = editor.board.geometry(item);
  const reach = reachOf(item, editor);
  const swipe = Geometry.line([from, to]);
  const about = grown(swipe.bounds, reach);
  if (!overlaps(about, grown(geometry.bounds, reach))) return false;
  for (const [a, b] of geometry.sides()) {
    if (Math.max(a.x, b.x) < about.x || Math.min(a.x, b.x) > about.x + about.w) continue;
    if (Math.max(a.y, b.y) < about.y || Math.min(a.y, b.y) > about.y + about.h) continue;
    const side = Geometry.line([a, b]);
    const near =
      swipe.distanceTo(a) <= reach ||
      swipe.distanceTo(b) <= reach ||
      side.distanceTo(from) <= reach ||
      side.distanceTo(to) <= reach;
    if (near || (apart(a, b, from, to) && apart(from, to, a, b))) return true;
  }
  return false;
}

/** Whether two points are on either side of a line. */
function apart(from: Point, to: Point, a: Point, b: Point): boolean {
  const side = ({ x, y }: Point) => (to.x - from.x) * (y - from.y) - (x - from.x) * (to.y - from.y);
  return side(a) * side(b) < 0;
}
