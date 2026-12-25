import type { Point } from "../geometry/bounds";
import { isWorded } from "../shapes/worded";
import type { Editor } from "./editor";
import { itemUnder } from "./select-tool";
import type { Cursor, Pointer, Press, Tool } from "./tool";

/** Writes where it is pressed: the words of what is there, or a text of their own from there. */
export class TextTool implements Tool {
  readonly id = "text";
  readonly letter = "t";
  readonly cursor: Cursor = { kind: "text" };
  readonly entered: Point = { x: 0, y: 0 };
  readonly #write: (at: Point) => void;

  constructor(write: (at: Point) => void) {
    this.#write = write;
  }

  press(pointer: Pointer, editor: Editor): Press | null {
    if (pointer.button === 2) return null;
    const write = () => {
      const item = itemUnder(pointer, editor);
      editor.take();
      if (!item || !isWorded(item)) {
        this.#write(pointer.board);
        return;
      }
      editor.select([item.id], item.group?.[0] ?? null);
      editor.open(item);
    };
    return { click: write, drag: () => ({ move() {}, end: write }) };
  }
}
