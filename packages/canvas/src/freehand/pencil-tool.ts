import { enclosing } from "../geometry/bounds";
import type { Stroke } from "../model/board-item";
import { type ChosenWidth, drawnAt } from "../shapes/line-width";
import type { Editor } from "../tools/editor";
import type { Cursor, Pointer, Press, Tool } from "../tools/tool";
import { Trail } from "./trail";

/** What the person chose for what they draw next; a width absent, the one that suits the zoom. */
export type StrokeLook = ChosenWidth & Partial<Pick<Stroke, "color">>;

/** Draws freehand, and stays in hand: a word is many strokes. A click draws a dot. */
export class PencilTool implements Tool {
  readonly id = "pencil";
  readonly letter = "p";
  readonly cursor: Cursor = { kind: "cross" };
  readonly #look: () => StrokeLook;

  constructor(look: () => StrokeLook = () => ({})) {
    this.#look = look;
  }

  press(pointer: Pointer, editor: Editor): Press | null {
    if (pointer.button === 2) return null;
    editor.select([]);
    const id = editor.newId();
    const look = drawnAt(editor.camera.zoom, this.#look());
    const { x, y } = pointer.board;
    const write = ({ points, pressures }: Required<Pick<Stroke, "points" | "pressures">>) => {
      const box = enclosing(points.map((point) => ({ ...point, w: 0, h: 0 })));
      const base = { typeName: "object", kind: "draw", parentId: null, color: null } as const;
      const size = { w: box?.w ?? 0, h: box?.h ?? 0 };
      // In a section once dropped, before its last points are written.
      const { parentId } = editor.store.get(id) ?? base;
      editor.write([{ ...base, ...look, id, parentId, x, y, ...size, points, pressures }]);
    };
    const held = { kind: "point", ids: new Set([id]) } as const;
    return {
      click: (released) => {
        write(new Trail(released.board, released.time, look, released.pressure));
        editor.constrain(held).drop(released);
      },
      drag: (start) => {
        const trail = new Trail(start.board, start.time, look, start.pressure);
        editor.constrain(held);
        return {
          scrolls: true,
          move: ({ board, time, pressure }) => {
            trail.add(board, time, editor.camera.zoom, pressure);
            write(trail);
          },
          end: () => write(trail.ended(editor.camera.zoom)),
        };
      },
    };
  }
}
