import type { Bounds, Point } from "../geometry/bounds";
import type { Arrow, BoardItem, Shape } from "../model/board-item";
import type { Editor } from "../tools/editor";
import type { Cursor, Gesture, Modifiers, Pointer, Press, Tool } from "../tools/tool";
import { type ChosenWidth, drawnAt } from "./line-width";

/** The side of a shape put down by a click, in CSS pixels. */
const CLICKED = 100;
/** What Enter draws of a line and of an arrow. */
export const ENTERED_LINE: Point = { x: 200, y: 0 };
/** A line drawn with Shift goes by this many degrees. */
const TURN_STEP = 15;

/** What the person chose for what they draw next; a width absent, the one that suits the zoom. */
export type ShapeLook = ChosenWidth & Partial<Pick<Shape, "color" | "fill" | "round" | "dash">>;
export type LineLook = ChosenWidth & Partial<Pick<Arrow, "color" | "dash">>;

const LETTERS = { rectangle: "r", ellipse: "o", diamond: "d" } as const;

/** Draws a shape from a corner to the other, or puts one down by a click, then selects it. */
export class ShapeTool implements Tool {
  readonly id: Shape["shape"];
  readonly letter: string;
  readonly cursor: Cursor = { kind: "cross" };
  readonly entered: Point = { x: 0, y: 0 };
  readonly #look: () => ShapeLook;

  constructor(shape: Shape["shape"], look: () => ShapeLook = () => ({})) {
    this.id = shape;
    this.letter = LETTERS[shape];
    this.#look = look;
  }

  press(pointer: Pointer, editor: Editor): Press | null {
    if (pointer.button === 2) return null;
    const make = (id: string, box: Bounds): Shape => {
      const { round, ...look } = drawnAt(editor.camera.zoom, this.#look());
      const corners = round && this.id !== "ellipse" ? { round } : {};
      const base = { typeName: "object", kind: "shape", parentId: null, color: null } as const;
      return { ...base, ...look, ...corners, id, shape: this.id, ...box };
    };
    return {
      click: (released) => {
        const side = Math.max(1, Math.round(CLICKED / editor.camera.zoom));
        const corner = (middle: number) => Math.round(middle - side / 2);
        const { x, y } = pointer.board;
        const id = editor.newId();
        editor.write([make(id, { x: corner(x), y: corner(y), w: side, h: side })]);
        // A click has no gesture to end: what a constraint does of the drop is asked here.
        editor.constrain({ kind: "point", ids: new Set([id]) }).drop(released);
        handOver(editor, id);
      },
      drag: (start) =>
        drawGesture(editor, start, (id, from, way, keys) => make(id, boxOf(from, way, keys))),
    };
  }
}

/** Draws a straight line, an arrow with no head, then selects it. */
export class LineTool implements Tool {
  readonly id = "line";
  readonly letter = "l";
  readonly cursor: Cursor = { kind: "cross" };
  readonly entered = ENTERED_LINE;
  readonly #look: () => LineLook;

  constructor(look: () => LineLook = () => ({})) {
    this.#look = look;
  }

  press(pointer: Pointer, editor: Editor): Press | null {
    if (pointer.button === 2) return null;
    return {
      drag: (start) =>
        drawGesture(editor, start, (id, from, way, { shift }): Arrow => {
          const end = shift ? stepped(way) : way;
          return {
            ...{ typeName: "object", kind: "arrow", parentId: null, color: null },
            ...{ head: "none", fromId: null, toId: null },
            ...drawnAt(editor.camera.zoom, this.#look()),
            id,
            ...from,
            w: Math.abs(end.x),
            h: Math.abs(end.y),
            points: [{ x: 0, y: 0 }, end],
          };
        }),
    };
  }
}

/** Draws one item from the press to the pointer, both on whole pixels but where a constraint says. */
function drawGesture(
  editor: Editor,
  start: Pointer,
  make: (id: string, from: Point, way: Point, keys: Modifiers) => BoardItem,
): Gesture {
  const id = editor.newId();
  const from = { x: Math.round(start.board.x), y: Math.round(start.board.y) };
  let way: Point = { x: 0, y: 0 };
  editor.select([]);
  const constraints = editor.constrain({ kind: "point", ids: new Set([id]) });
  return {
    scrolls: true,
    move(pointer) {
      const { x, y } = pointer.board;
      const free = { x: Math.round(x) - from.x, y: Math.round(y) - from.y };
      const boxAt = (by: Point): Bounds => ({ x: from.x + by.x, y: from.y + by.y, w: 0, h: 0 });
      way = constraints.adjust(free, boxAt, pointer);
      if (pointer.shift) {
        // A square, or a line held to an angle, does not end where the guides would say.
        way = free;
        constraints.guides = [];
        constraints.target = null;
      }
      editor.write([make(id, from, way, pointer)]);
      editor.show({});
    },
    end() {
      if (way.x === 0 && way.y === 0) editor.remove([id]);
      else handOver(editor, id);
    },
  };
}

function handOver(editor: Editor, id: string): void {
  editor.select([id]);
  editor.take();
}

/** The box a drag draws: with Shift as wide as high, with Alt about where it began. */
function boxOf(from: Point, way: Point, { shift, alt }: Modifiers): Bounds {
  const side = Math.max(Math.abs(way.x), Math.abs(way.y));
  const along = (start: number, by: number) => {
    // Never flat, or there would be nothing of it to take hold of.
    const length = Math.max(1, shift ? side : Math.abs(by));
    if (alt) return { at: start - length, length: 2 * length };
    return { at: by < 0 ? start - length : start, length };
  };
  const across = along(from.x, way.x);
  const down = along(from.y, way.y);
  return { x: across.at, y: down.at, w: across.length, h: down.length };
}

function stepped({ x, y }: Point): Point {
  const step = (TURN_STEP * Math.PI) / 180;
  const angle = Math.round(Math.atan2(y, x) / step) * step;
  const length = Math.hypot(x, y);
  // To a tenth of a pixel, and never `-0`, which the store would tell from 0.
  const onto = (value: number) => Math.round(value * 10) / 10 + 0;
  return { x: onto(length * Math.cos(angle)), y: onto(length * Math.sin(angle)) };
}
