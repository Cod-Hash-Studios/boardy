import type { Point } from "../geometry/bounds";
import type { Section } from "../model/board-item";
import { LIMITS } from "../model/limits";
import type { Editor } from "../tools/editor";
import type { Cursor, Gesture, Pointer, Press, Tool } from "../tools/tool";
import { adopt, settle } from "./homes";

/** Draws a section: a zone on the page itself, else in the section it lies in, with what lies in it. */
export class SectionTool implements Tool {
  readonly id = "section";
  readonly letter = "f";
  readonly cursor: Cursor = { kind: "cross" };
  readonly entered: Point = { x: 400, y: 300 };
  readonly #names: { readonly zone: string; readonly section: string };

  constructor(names: { readonly zone: string; readonly section: string }) {
    this.#names = names;
  }

  press(pointer: Pointer, editor: Editor): Press | null {
    if (pointer.button === 2) return null;
    return { drag: (start) => this.#draw(editor, start) };
  }

  #draw(editor: Editor, start: Pointer): Gesture {
    const id = editor.newId();
    const constraints = editor.constrain({ kind: "point", ids: new Set([id]) });
    const from = { x: Math.round(start.board.x), y: Math.round(start.board.y) };
    const cornerAt = ({ x, y }: Point) => ({ x: start.board.x + x, y: start.board.y + y });
    return {
      scrolls: true,
      move(pointer) {
        const { board } = pointer;
        const free = { x: board.x - start.board.x, y: board.y - start.board.y };
        const boxAt = (delta: Point) => ({ ...cornerAt(delta), w: 0, h: 0 });
        const to = cornerAt(constraints.adjust(free, boxAt, pointer));
        const across = along(from.x, to.x);
        const down = along(from.y, to.y);
        const box = { x: across.at, y: down.at, w: across.length, h: down.length };
        const drawn: Section = {
          id,
          typeName: "section",
          name: "",
          color: null,
          parentId: null,
          ...box,
        };
        editor.write([drawn]);
        editor.show({});
      },
      end: () => {
        settle(editor, [id]);
        const made = editor.board.get(id);
        if (made?.typeName === "section") {
          const name = made.parentId === null ? this.#names.zone : this.#names.section;
          editor.write([{ ...made, name }]);
          adopt(editor, made);
        }
        editor.select([id]);
        editor.take();
      },
    };
  }
}

function along(from: number, to: number): { readonly at: number; readonly length: number } {
  // The least a section measures when it is resized too.
  const length = Math.max(LIMITS.screenMin, Math.abs(Math.round(to) - from));
  return { at: to < from ? from - length : from, length };
}
