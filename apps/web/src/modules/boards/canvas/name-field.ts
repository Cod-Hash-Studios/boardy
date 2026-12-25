import type { Section } from "@app/canvas/model/board-item";
import type { Editor } from "@app/canvas/tools/editor";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import type { BoardScene } from "./board-scene";
import { focusBoard } from "./hands";

/** How far over its section a name that is not shown is typed, in CSS pixels. */
const ABOVE = 28;

export interface NameFieldOptions {
  readonly host: HTMLElement;
  readonly editor: Editor;
  /** What a screen reader calls it. */
  readonly label: string;
  readonly nameOf: BoardScene["nameOf"];
  readonly onClose: () => void;
}

/** A zone's or a section's name typed where it is written (BRD-05), on its pill. */
export class NameField {
  readonly id: string;
  readonly #options: NameFieldOptions;
  readonly #input = document.createElement("input");
  readonly #was: string;
  #isClosed = false;

  constructor({ id, name }: Section, options: NameFieldOptions) {
    this.id = id;
    this.#options = options;
    this.#was = name;
    const input = this.#input;
    input.value = name;
    input.maxLength = BOARD_LIMITS.nodeName;
    input.setAttribute("aria-label", options.label);
    Object.assign(input.style, {
      ...{ position: "absolute", left: "0", top: "0", boxSizing: "border-box", border: "0" },
      // Safari types in no field of a page that selects nothing, as the board's is.
      ...{ userSelect: "text", webkitUserSelect: "text" },
      ...{
        height: "24px",
        padding: "0 9px",
        borderRadius: "var(--radius-item)",
        fieldSizing: "content",
      },
      ...{ fontFamily: "inherit", fontSize: "12px", fontWeight: "600", outline: "none" },
    });
    // The board takes no part in what is done here, but for a wheel, which looks around, and a key let
    // go: the page waits to write until the one that opened the field is.
    for (const type of ["pointerdown", "pointermove", "pointerup", "contextmenu"])
      input.addEventListener(type, (event) => event.stopPropagation());
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
      event.preventDefault();
      this.close();
      focusBoard(options.host);
    });
    input.addEventListener("blur", () => this.close());
    this.place();
    options.host.append(input);
    input.focus({ preventScroll: true });
    input.select();
  }

  /** In the frame the board is drawn in. */
  place(): void {
    const { editor, nameOf } = this.#options;
    const section = editor.board.get(this.id);
    const name = nameOf(this.id);
    // Removed meanwhile by someone else: there is nothing to name any more.
    if (!section || !name) {
      this.close();
      return;
    }
    const { x, y, zoom } = editor.camera;
    const at = name.place ?? { x: (section.x - x) * zoom, y: (section.y - y) * zoom - ABOVE, w: 0 };
    Object.assign(this.#input.style, {
      transform: `translate(${at.x}px, ${at.y}px)`,
      minWidth: `${at.w}px`,
      backgroundColor: name.fill,
      color: name.ink,
    });
  }

  /** The name typed is kept, unless it says nothing. */
  close(): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    const { editor, onClose } = this.#options;
    const name = this.#input.value.trim();
    this.#input.remove();
    const section = editor.board.get(this.id);
    if (section?.typeName === "section" && name !== "" && name !== this.#was)
      editor.step(() => editor.write([{ ...section, name }]));
    onClose();
  }
}
