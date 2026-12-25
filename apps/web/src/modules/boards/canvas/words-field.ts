import type { Words } from "@app/canvas/shapes/worded";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { chordOf, isMac } from "../engine/keys";
import {
  isMarked,
  lookTyped,
  type MarkKind,
  type MarkLook,
  marksTyped,
  marksWith,
  partsOf,
} from "./marks";

/** Two changes closer than this, in milliseconds, are undone together. */
const TOGETHER_MS = 600;

/** Where the words stand in the view and how they are written, in CSS pixels. */
export interface FieldLayout {
  readonly x: number;
  readonly y: number;
  /** The width their lines are cut at, or that they stand in; absent, as wide as they are. */
  readonly w?: number;
  readonly wraps: boolean;
  readonly align: "start" | "center" | "end";
  /** Degrees, about a point of the view. */
  readonly angle: number;
  readonly about: { readonly x: number; readonly y: number };
  readonly size: number;
  readonly line: number;
  readonly family: string;
  readonly codeFamily: string;
  /** How far a part in `codeFamily` is let down, to stand where the canvas draws it. */
  readonly codeDrop: number;
  readonly ink: string;
}

interface State {
  readonly words: Words;
  readonly range: readonly [number, number];
}

export interface FieldOptions {
  readonly words: Words;
  /** What a screen reader calls it. */
  readonly label: string;
  readonly onChange: (words: Words) => void;
  /** Escape, or the focus gone elsewhere; `toBoard`, the keyboard goes back to the board. */
  readonly onLeave: (toBoard: boolean) => void;
  /** The part of the words selected changed, or how it is written. */
  readonly onSelect: () => void;
  /** Whether the focus may go there and the words still be typed: their own bar. */
  readonly keeps: (target: EventTarget | null) => boolean;
}

/**
 * The words of one object under a person's fingers: a real field of the page, so that accents, a
 * phone's keyboard, the spelling and the selection are the browser's. What it holds is a text and its
 * marks; the page's own nodes are read after each key, and written again when they say it otherwise.
 */
export class WordsField {
  readonly root: HTMLElement;
  readonly #layer = document.createElement("div");
  readonly #options: FieldOptions;
  readonly #abort = new AbortController();
  #words: Words;
  /** The look chosen for what is typed next, with nothing selected. */
  #next: MarkLook | null = null;
  #range: readonly [number, number] = [0, 0];
  #past: State[] = [];
  #future: State[] = [];
  #changedAt = Number.NEGATIVE_INFINITY;

  constructor(host: HTMLElement, options: FieldOptions) {
    this.#options = options;
    this.#words = options.words;
    const root = document.createElement("div");
    root.contentEditable = "true";
    root.dataset.boardWords = "";
    root.setAttribute("role", "textbox");
    root.setAttribute("aria-multiline", "true");
    root.setAttribute("aria-label", options.label);
    Object.assign(root.style, {
      ...{ position: "absolute", left: "0", top: "0", minWidth: "1px", outline: "none" },
      ...{
        userSelect: "text",
        webkitUserSelect: "text",
        cursor: "var(--cursor-text)",
        pointerEvents: "auto",
      },
      ...{ textRendering: "geometricPrecision", overflowWrap: "anywhere" },
    });
    this.root = root;
    this.#render();
    // Clipped, not hidden: a caret out of view would have the browser scroll what hides it.
    Object.assign(this.#layer.style, {
      ...{ position: "absolute", inset: "0", overflow: "clip", pointerEvents: "none" },
    });
    this.#layer.append(root);
    host.append(this.#layer);
    this.#listen();
  }

  get words(): Words {
    return this.#words;
  }

  /** The part selected, or where the caret is, as two places of the text. */
  get range(): readonly [number, number] {
    return this.#range;
  }

  focus(all: boolean): void {
    this.root.focus({ preventScroll: true });
    this.#select(
      all ? [0, this.#words.text.length] : [this.#words.text.length, this.#words.text.length],
    );
  }

  /** The words as someone else left them. */
  adopt(words: Words): void {
    this.#words = words;
    this.#past = [];
    this.#future = [];
    this.#render();
    this.#select([words.text.length, words.text.length]);
  }

  lay(layout: FieldLayout): void {
    const { x, y, w, about, angle, size, align } = layout;
    const style = {
      whiteSpace: layout.wraps ? "pre-wrap" : "pre",
      width: w === undefined ? "max-content" : `${w}px`,
      textAlign: align,
      fontFamily: layout.family,
      fontSize: `${size}px`,
      lineHeight: `${layout.line}px`,
      minHeight: `${layout.line}px`,
      color: layout.ink,
      caretColor: layout.ink,
      transformOrigin: `${about.x - x}px ${about.y - y}px`,
      transform: `translate(${x}px, ${y}px) rotate(${angle}deg)`,
    };
    Object.assign(this.root.style, style);
    this.root.style.setProperty("--words-code", layout.codeFamily);
    this.root.style.setProperty("--words-code-drop", `${layout.codeDrop}px`);
  }

  /** Whether the part selected is written so, or what is typed next will be. */
  isMarked(kind: MarkKind): boolean {
    const { text, marks } = this.#words;
    const [from, to] = this.#range;
    if (from === to) return (this.#next ?? lookTyped(marks, from))[kind] !== undefined;
    return isMarked(text, marks, this.#range, kind);
  }

  /** The address of the link the selection is in, or begins in. */
  get link(): string {
    const [from, to] = this.#range;
    const part = partsOf(this.#words.text, this.#words.marks).find(
      (one) => one.look.link !== undefined && one.from <= from && one.from + one.text.length >= to,
    );
    return part?.look.link ?? "";
  }

  /** Where the part selected stands in the window; `null` with nothing selected. */
  get selected(): DOMRect | null {
    const [start, end] = this.#range.map((at) => this.#nodeAt(at));
    if (!start || !end || this.#range[0] === this.#range[1]) return null;
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range.getBoundingClientRect();
  }

  /** The keyboard comes back to the words, the same part selected. */
  resume(): void {
    this.root.focus({ preventScroll: true });
    this.#select(this.#range);
  }

  toggle(kind: Exclude<MarkKind, "link">): void {
    const isOn = this.isMarked(kind);
    const [from, to] = this.#range;
    if (from === to) {
      const { [kind]: _was, ...others } = this.#next ?? lookTyped(this.#words.marks, from);
      this.#changedAt = Number.NEGATIVE_INFINITY;
      this.#next = isOn ? others : { ...others, [kind]: true };
      this.#options.onSelect();
      return;
    }
    this.#mark(isOn ? { [kind]: null } : { [kind]: true });
  }

  /** The part selected leads to an address, or nowhere any more with `null`. */
  setLink(link: string | null): void {
    if (this.#range[0] !== this.#range[1]) this.#mark({ link });
  }

  /** Its words are kept as they stand, no key reaching it: it goes once the board draws them. */
  rest(): void {
    this.#abort.abort();
    this.root.contentEditable = "false";
    this.root.setAttribute("aria-hidden", "true");
    this.root.style.pointerEvents = "none";
  }

  close(): void {
    this.#abort.abort();
    this.#layer.remove();
  }

  #mark(look: Parameters<typeof marksWith>[3]): void {
    const { text, marks } = this.#words;
    const next = marksWith(text, marks, this.#range, look);
    if (next.length > BOARD_LIMITS.marks) return;
    this.#change({ text, marks: next }, this.#range, false);
  }

  #replace(text: string, [from, to] = this.#range): void {
    const { text: was, marks } = this.#words;
    const put = pasted(text, BOARD_LIMITS.noteText - was.length + to - from);
    const look = this.#next ?? lookTyped(marks, from);
    const words = {
      text: was.slice(0, from) + put + was.slice(to),
      marks: marksTyped(was, marks, { from, to, length: put.length, look }),
    };
    this.#change(words, [from + put.length, from + put.length], false);
  }

  #change(words: Words, range: readonly [number, number], isTyped: boolean): void {
    const now = performance.now();
    if (!isTyped || now - this.#changedAt > TOGETHER_MS)
      this.#past.push({ words: this.#words, range: this.#range });
    this.#changedAt = isTyped ? now : Number.NEGATIVE_INFINITY;
    this.#future = [];
    this.#next = null;
    this.#words = words;
    this.#range = range;
    if (!isTyped) this.#show();
    this.#options.onChange(words);
  }

  #back(from: State[], to: State[]): void {
    const state = from.pop();
    if (!state) return;
    to.push({ words: this.#words, range: this.#range });
    this.#words = state.words;
    this.#range = state.range;
    this.#changedAt = Number.NEGATIVE_INFINITY;
    this.#show();
    this.#options.onChange(state.words);
  }

  #show(): void {
    this.#render();
    this.#select(this.#range);
  }

  /** What the browser did of a key: the page's own nodes say the text, the caret where it ends. */
  #read(isComposing: boolean): void {
    const text = this.root.textContent ?? "";
    const { text: was, marks } = this.#words;
    if (text !== was && text.length <= BOARD_LIMITS.noteText) {
      const caret = this.#rangeNow()?.[1] ?? text.length;
      const tail = text.length - caret;
      let from = 0;
      const most = Math.min(caret, was.length - tail);
      while (from < most && was[from] === text[from]) from++;
      const to = Math.max(from, was.length - tail);
      const look = this.#next ?? lookTyped(marks, to > from ? from + 1 : from);
      const next = marksTyped(was, marks, { from, to, length: caret - from, look });
      this.#change({ text, marks: next }, [caret, caret], true);
      // What is being composed is still typed in the same look.
      if (isComposing) this.#next = look;
    }
    if (!isComposing && !this.#isShown()) this.#show();
    this.#options.onSelect();
  }

  #listen(): void {
    const { signal } = this.#abort;
    const { root } = this;
    const mac = isMac();
    // The board takes no part in what is done here, but for a wheel, which looks around, and a key let
    // go: the page waits to write until the one that opened the field is.
    for (const type of ["pointerdown", "pointermove", "pointerup", "dblclick", "contextmenu"])
      root.addEventListener(type, (event) => event.stopPropagation(), { signal });
    root.addEventListener(
      "beforeinput",
      (event) => {
        const type = event.inputType;
        if (type === "insertParagraph" || type === "insertLineBreak") this.#replace("\n");
        else if (type === "historyUndo") this.#back(this.#past, this.#future);
        else if (type === "historyRedo") this.#back(this.#future, this.#past);
        // The looks go by the keys below, on every platform alike.
        else if (!type.startsWith("format")) return;
        event.preventDefault();
      },
      { signal },
    );
    root.addEventListener("input", (event) => this.#read((event as InputEvent).isComposing), {
      signal,
    });
    root.addEventListener("compositionend", () => this.#read(false), { signal });
    root.addEventListener(
      "paste",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.#replace(event.clipboardData?.getData("text/plain") ?? "");
      },
      { signal },
    );
    root.addEventListener("drop", (event) => event.preventDefault(), { signal });
    root.addEventListener(
      "keydown",
      (event) => {
        event.stopPropagation();
        if (event.isComposing) return;
        if (this.#keyed(event, mac)) event.preventDefault();
      },
      { signal },
    );
    root.addEventListener(
      "focusout",
      ({ relatedTarget }) => {
        if (!this.#options.keeps(relatedTarget)) this.#options.onLeave(false);
      },
      { signal },
    );
    document.addEventListener(
      "selectionchange",
      () => {
        const range = this.#rangeNow();
        if (!range || (range[0] === this.#range[0] && range[1] === this.#range[1])) return;
        this.#range = range;
        this.#next = null;
        this.#options.onSelect();
      },
      { signal },
    );
  }

  /** Whether a key was the field's own to answer. */
  #keyed(event: KeyboardEvent, mac: boolean): boolean {
    const command = mac ? event.metaKey : event.ctrlKey;
    if (event.key === "Escape" || (event.key === "Enter" && command)) {
      this.#options.onLeave(true);
      return true;
    }
    const chord = chordOf(event, mac);
    if (chord === "undo") this.#back(this.#past, this.#future);
    if (chord === "redo") this.#back(this.#future, this.#past);
    if (chord) return true;
    if (!command || event.altKey) return false;
    const kind = event.shiftKey ? SHIFTED[event.code] : PLAIN[event.key.toLowerCase()];
    if (!kind) return false;
    this.toggle(kind);
    return true;
  }

  #render(): void {
    const { text } = this.#words;
    const parts: Node[] = this.#parts().map((part) => {
      const span = document.createElement("span");
      span.dataset.look = part.key;
      Object.assign(span.style, styleOf(part.look));
      span.textContent = part.text;
      return span;
    });
    // A line with nothing on it yet is there to be written on.
    if (text === "" || text.endsWith("\n")) parts.push(document.createElement("br"));
    this.root.replaceChildren(...parts);
  }

  /** Whether the page's nodes are those the words would be written with. */
  #isShown(): boolean {
    const { text } = this.#words;
    const nodes = [...this.root.childNodes];
    if (text === "" || text.endsWith("\n")) {
      if (nodes.pop()?.nodeName !== "BR") return false;
    }
    const parts = this.#parts();
    return (
      nodes.length === parts.length &&
      parts.every((part, at) => {
        const node = nodes[at];
        return (
          node instanceof HTMLElement &&
          node.dataset.look === part.key &&
          node.childElementCount === 0 &&
          node.textContent === part.text
        );
      })
    );
  }

  #parts() {
    const { text, marks } = this.#words;
    return partsOf(text, marks)
      .filter((part) => part.text !== "")
      .map((part) => ({ ...part, key: JSON.stringify(part.look) }));
  }

  #rangeNow(): readonly [number, number] | null {
    const selection = document.getSelection();
    if (!selection?.anchorNode || !selection.focusNode) return null;
    if (!this.root.contains(selection.anchorNode) || !this.root.contains(selection.focusNode))
      return null;
    const from = this.#placeOf(selection.anchorNode, selection.anchorOffset);
    const to = this.#placeOf(selection.focusNode, selection.focusOffset);
    return from < to ? [from, to] : [to, from];
  }

  #placeOf(node: Node, offset: number): number {
    const before = document.createRange();
    before.selectNodeContents(this.root);
    before.setEnd(node, offset);
    return before.toString().length;
  }

  #select(range: readonly [number, number]): void {
    this.#range = range;
    const [from, to] = range.map((at) => this.#nodeAt(at));
    if (from && to)
      document.getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
    this.#options.onSelect();
  }

  #nodeAt(at: number): { node: Node; offset: number } {
    let left = at;
    for (const child of this.root.childNodes) {
      const node = child.firstChild;
      const { length } = child.textContent ?? "";
      if (node && left <= length) return { node, offset: left };
      left -= length;
    }
    return { node: this.root, offset: 0 };
  }
}

/** Words from elsewhere as a text of the board holds them, cut to the room there is. */
export function pasted(text: string, room: number): string {
  return (
    text
      .replace(/\r\n?/g, "\n")
      .slice(0, room)
      // Cut inside a character written in two units, it would leave half of one, which no store takes.
      .replace(/[\uD800-\uDBFF]$/, "")
  );
}

/** With ⌘ or Ctrl, by the letter the key prints. */
const PLAIN: Readonly<Record<string, Exclude<MarkKind, "link">>> = {
  b: "bold",
  i: "italic",
  e: "code",
};
/** And with Shift, by the key's place: what it prints is another letter's. */
const SHIFTED: Readonly<Record<string, Exclude<MarkKind, "link">>> = { KeyX: "strike" };

/** As the canvas draws each look (`drawing-words.ts`). */
function styleOf({ bold, italic, strike, code, link }: MarkLook): Partial<CSSStyleDeclaration> {
  const lines = [...(strike ? ["line-through"] : []), ...(link ? ["underline"] : [])];
  return {
    // The lines keep the height of the text's own, whatever is in them.
    lineHeight: "0",
    ...(bold ? { fontWeight: "700" } : {}),
    ...(italic ? { fontStyle: "italic" } : {}),
    ...(lines.length > 0
      ? { textDecorationLine: lines.join(" "), textDecorationThickness: "0.0625em" }
      : {}),
    ...(code
      ? { fontFamily: "var(--words-code)", position: "relative", top: "var(--words-code-drop)" }
      : {}),
  };
}
