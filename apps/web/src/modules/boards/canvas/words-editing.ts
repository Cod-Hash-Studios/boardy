import { pathOf } from "@app/canvas/arrows/arrows";
import { pointAlong } from "@app/canvas/arrows/path";
import type { BoardItem, Note } from "@app/canvas/model/board-item";
import type { Ruler } from "@app/canvas/render/ruler";
import type { Faces } from "@app/canvas/render/scene";
import {
  isWorded,
  labelSizeOf,
  lineOf,
  type Worded,
  type Words,
  withWords,
  wordsOf,
} from "@app/canvas/shapes/worded";
import { LINE_HEIGHT, SIZE, wordsBox, wordsIn } from "@app/canvas/shapes/words";
import type { Editor } from "@app/canvas/tools/editor";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { focusBoard } from "./hands";
import { MARK_KINDS, type MarkKind } from "./marks";
import { type FieldLayout, pasted, WordsField } from "./words-field";

type Point = { readonly x: number; readonly y: number };

/** The words were not drawn within this long, in milliseconds: the field goes all the same. */
const LONGEST_REST_MS = 1500;
/** Between an object and the text that takes the words typed on it, in board pixels. */
const ASIDE = 12;

export interface WordsEditingOptions {
  readonly host: HTMLElement;
  readonly editor: Editor;
  readonly ruler: Pick<Ruler, "baselineOf" | "laidBaselineOf" | "measureOf">;
  readonly faces: Faces;
  /** What a screen reader calls the field. */
  readonly label: string;
  /** The colour, the face and the size chosen for the next text. */
  readonly look: () => Partial<Pick<Note, "color" | "font" | "size">>;
  /** What an object's words are drawn in, as CSS. */
  readonly inkOf: (id: string) => string;
  /** Words are typed, or no more: what is written meanwhile is one write and one undo. */
  readonly onTyping: (isTyped: boolean) => void;
  /** Whose words are typed, which the board then leaves to the field. */
  readonly onTyped: (id: string | null) => void;
  /** Whether the board draws an object's words as they now are. */
  readonly isWritten: (id: string) => boolean;
  /** An object as the page has it, without the words being typed; none for one not written yet. */
  readonly heldOf: (id: string) => BoardItem | undefined;
  /** Someone else changed or removed what was written on: the words typed are a text of their own. */
  readonly onSetApart: () => void;
  /** Something of what is typed, or of how, changed. */
  readonly onChange: () => void;
}

/** The part selected of the words typed. */
export interface WordsSelected {
  readonly at: {
    /** In the view, from the board's own corner. */
    readonly x: number;
    readonly top: number;
    readonly bottom: number;
    readonly marked: readonly MarkKind[];
    readonly link: string;
  };
  readonly field: WordsField;
}

/** What is written on. */
interface Written {
  readonly field: WordsField;
  readonly id: string;
  /** The item as it was last known, whether or not it is on the board. */
  item: Worded;
  /** Its words as the board has them, without what is typed. */
  base: Words;
  /** Its own height, before the words made it grow. */
  height: number;
  /** How wide and high it was with its first words, which it takes back with them. */
  size: { readonly w: number; readonly h: number };
}

/**
 * Words written on the board: a field laid where the object draws them, each key changing the object,
 * so that a shape grows, an arrow opens and what is bound to them follows, the whole written once the
 * field is left.
 */
export class WordsEditing {
  readonly #options: WordsEditingOptions;
  /** The fields left, each until the board draws its words. */
  readonly #resting = new Map<WordsField, { id: string; since: number }>();
  readonly #stop: () => void;
  #written: Written | null = null;

  constructor(options: WordsEditingOptions) {
    this.#options = options;
    this.#stop = options.editor.store.listen(({ updated, removed }, source) => {
      const id = this.#written?.id;
      if (source !== "remote" || id === undefined || !(updated.has(id) || removed.has(id))) return;
      // Once whoever changes the board is done with it.
      queueMicrotask(() => this.#compare());
    });
  }

  /** The field words are typed in, if any. */
  get field(): WordsField | null {
    return this.#written?.field ?? null;
  }

  get selected(): WordsSelected | null {
    const field = this.field;
    const part = field?.selected;
    if (!field || !part) return null;
    const { left, top } = this.#options.host.getBoundingClientRect();
    return {
      field,
      at: {
        x: Math.round(part.x + part.width / 2 - left),
        top: Math.round(part.top - top),
        bottom: Math.round(part.bottom - top),
        marked: MARK_KINDS.filter((kind) => field.isMarked(kind)),
        link: field.link,
      },
    };
  }

  /** Begins a text from a point of the board: it is on it once it says something. */
  write(at: Point): void {
    this.open(this.#textAt(at));
  }

  /** Puts words pasted on the board as a text from a point, which nothing is typed in. */
  paste(words: string, at: Point): void {
    // The blank lines about it are of where it was copied.
    const text = pasted(words, BOARD_LIMITS.noteText).replace(/^\s*\n|\s+$/g, "");
    if (text === "") return;
    this.close();
    const { editor, ruler } = this.#options;
    const note = withWords(this.#textAt(at), { text, marks: [] }, ruler.measureOf);
    editor.take();
    editor.step(() => editor.write([note]));
    editor.select([note.id]);
  }

  /** A text that says nothing yet, as the next one is written. */
  #textAt(at: Point): Note {
    const { editor, look } = this.#options;
    const id = editor.newId();
    const note: Note = {
      ...{ color: null, ...look() },
      ...{ id, typeName: "object", kind: "note", parentId: null, text: "", w: 1, h: 1 },
      ...{ x: Math.round(at.x), y: Math.round(at.y) },
    };
    return { ...note, h: lineOf(note) };
  }

  /** Puts an object on the board and writes on it, one change and one undo with its words. */
  add(item: Worded): void {
    this.close();
    const { editor, onTyping } = this.#options;
    onTyping(true);
    editor.step(() => editor.write([item]));
    editor.select([item.id]);
    this.open(item);
  }

  /** Writes on an object: all its words are selected, as a field's are when it is entered. */
  open(item: Worded): void {
    this.close();
    const { editor, host, label, onChange, onTyping, onTyped } = this.#options;
    if (editor.board.isLocked(item)) return;
    const base = wordsOf(item);
    onTyping(true);
    onTyped(item.id);
    const field = new WordsField(host, {
      words: base,
      label,
      onChange: (words) => this.#type(words),
      onLeave: (toBoard) => {
        this.close();
        if (toBoard) focusBoard(host);
      },
      onSelect: onChange,
      keeps: (target) => target instanceof Element && target.closest("[data-words-bar]") !== null,
    });
    const { w, h } = item;
    this.#written = { field, id: item.id, item, base, height: h, size: { w, h } };
    this.place();
    field.focus(true);
    onChange();
  }

  /** The field is left, its words kept; a text that says nothing goes. */
  close(): void {
    const written = this.#written;
    if (!written) return;
    this.#written = null;
    const { editor, onChange, onTyping, onTyped } = this.#options;
    const { field, id } = written;
    const { text } = field.words;
    const item = editor.board.get(id);
    field.rest();
    if (item && isWorded(item) && text.trim() === "") {
      if (item.kind === "note") editor.step(() => editor.remove([id]));
      else if (text !== "") this.#put(written, { text: "", marks: [] });
    }
    onTyped(null);
    onTyping(false);
    if (text.trim() === "" || !editor.board.get(id)) field.close();
    else this.#resting.set(field, { id, since: performance.now() });
    onChange();
  }

  destroy(): void {
    this.close();
    this.#stop();
    for (const field of this.#resting.keys()) field.close();
    this.#resting.clear();
  }

  /** In the frame the board is drawn in: the field goes where its object is, and once it is drawn. */
  place(): void {
    const { editor, isWritten } = this.#options;
    for (const [field, { id, since }] of this.#resting) {
      const now = editor.board.get(id);
      const isLate = performance.now() - since > LONGEST_REST_MS;
      if (now && isWorded(now) && !isLate && !isWritten(id)) {
        field.lay(this.#layoutOf(now));
        continue;
      }
      field.close();
      this.#resting.delete(field);
    }
    if (this.#written) this.#written.field.lay(this.#layoutOf(this.#written.item));
  }

  /** Whether a field waits for the board to draw its words. */
  get isResting(): boolean {
    return this.#resting.size > 0;
  }

  #type(words: Words): void {
    const written = this.#written;
    if (!written) return;
    const isThere = this.#options.editor.board.get(written.id) !== undefined;
    // Nothing is put on the board for a text that says nothing yet.
    if (!isThere && words.text.trim() === "") {
      written.item = withWords(written.item, words, this.#options.ruler.measureOf);
    } else this.#put(written, words);
    if (!isThere) this.#options.editor.select([written.id]);
    this.#options.onChange();
  }

  /** `held`, the object as someone else just left it: all this person did to it is these words. */
  #put(written: Written, words: Words, held?: Worded): void {
    const { editor, ruler } = this.#options;
    const now = held ?? editor.board.get(written.id) ?? written.item;
    if (!isWorded(now)) return;
    const next = withWords(now, words, ruler.measureOf, written.height);
    // Its first words again are no change at all, whoever measured them.
    const isBack = same(words, written.base) && !(now.kind !== "arrow" && now.angle);
    const put = isBack && next.kind !== "arrow" ? { ...next, ...written.size } : next;
    editor.step(() => editor.write([put]));
    const after = editor.board.get(written.id);
    if (after && isWorded(after)) written.item = after;
  }

  /** Someone else changed what is written on: their words and the ones typed are both kept. */
  #compare(): void {
    const written = this.#written;
    if (!written) return;
    const { editor, onChange } = this.#options;
    const { field, id, base } = written;
    const mine = field.words;
    const item = editor.board.get(id);
    if (!item || !isWorded(item)) {
      if (same(mine, base)) this.#leave(written);
      else this.#setApart(written, written.item);
      return;
    }
    // The one on the board mixes what they changed with what is typed: theirs is the page's.
    const held = this.#options.heldOf(id);
    if (!held || !isWorded(held)) return;
    const theirs = wordsOf(held);
    if (!same(theirs, base) && !same(theirs, mine) && !same(mine, base)) {
      editor.step(() => editor.write([held]));
      this.#setApart(written, { ...held, y: held.y + held.h + ASIDE });
      return;
    }
    const { w, h } = held;
    written.base = theirs;
    written.height = h;
    written.size = { w, h };
    if (same(mine, base) || same(mine, theirs)) {
      written.item = held;
      editor.step(() => editor.write([held]));
      if (!same(mine, theirs)) field.adopt(theirs);
    } else this.#put(written, mine, held);
    onChange();
  }

  #leave({ field }: Written): void {
    this.#written = null;
    field.close();
    this.#options.onTyped(null);
    this.#options.onTyping(false);
    this.#options.onChange();
  }

  /** The words typed go on as a text of their own, from the corner of `from`. */
  #setApart(written: Written, from: Worded): void {
    const { editor, onTyped, onSetApart, ruler } = this.#options;
    const { field } = written;
    const at = from.kind === "arrow" ? this.#middleOf(from) : from;
    const { size, font } = from.kind === "arrow" ? {} : from;
    const note: Note = {
      ...{ id: editor.newId(), typeName: "object", kind: "note", parentId: null, text: "" },
      ...{ color: from.kind === "note" ? from.color : null, x: at.x, y: at.y, w: 1, h: 1 },
      ...(size === undefined ? {} : { size }),
      ...(font === undefined ? {} : { font }),
    };
    const { id } = note;
    const item = withWords({ ...note, h: lineOf(note) }, field.words, ruler.measureOf);
    const { w, h } = item;
    const base = { text: "", marks: [] };
    this.#written = { field, id, item, base, height: h, size: { w, h } };
    onTyped(id);
    editor.step(() => editor.write([item]));
    editor.select([id]);
    onSetApart();
    this.#options.onChange();
  }

  #middleOf(arrow: Extract<Worded, { kind: "arrow" }>): Point {
    const { board } = this.#options.editor;
    const endOf = (id: string | null) => (id === null ? undefined : board.get(id));
    const { points } = pathOf(arrow, endOf(arrow.fromId), endOf(arrow.toId));
    return pointAlong(points, arrow.label?.at ?? 0.5);
  }

  /** Where the board draws these words, as the view now shows it. */
  #layoutOf(item: Worded): FieldLayout {
    const { editor, faces, inkOf, ruler } = this.#options;
    const { x: left, y: top, zoom } = editor.camera;
    const { text } = wordsOf(item);
    const size = item.kind === "arrow" ? SIZE : (item.size ?? SIZE);
    const face = faces[item.kind === "arrow" ? "plain" : (item.font ?? "plain")];
    const line = item.kind === "note" ? lineOf(item) : size * LINE_HEIGHT;
    let box: { x: number; y: number; w?: number };
    if (item.kind === "note") box = { x: item.x, y: item.y };
    else if (item.kind === "shape") {
      const { x, y, w, h } = wordsBox(item);
      const lines = Math.max(1, wordsIn(item, ruler.measureOf(item)).length);
      box = { x, y: y + (h - lines * line) / 2, w };
    } else {
      const middle = this.#middleOf(item);
      const { w } = labelSizeOf(item, ruler.measureOf);
      const h = text.split("\n").length * line;
      box = { x: middle.x - w / 2, y: middle.y - h / 2, w };
    }
    const drawn = ruler.baselineOf(face, size * zoom);
    const laid = ruler.laidBaselineOf(face, size * zoom, line * zoom, devicePixelRatio);
    const about = { x: item.x + item.w / 2, y: item.y + item.h / 2 };
    return {
      x: (box.x - left) * zoom,
      y: (box.y - top) * zoom + drawn - laid,
      ...(box.w === undefined ? {} : { w: box.w * zoom }),
      wraps: item.kind === "shape",
      align:
        item.kind === "note"
          ? "start"
          : item.kind === "arrow"
            ? "center"
            : (item.align ?? "center"),
      angle: item.kind === "arrow" ? 0 : (item.angle ?? 0),
      about: { x: (about.x - left) * zoom, y: (about.y - top) * zoom },
      size: size * zoom,
      line: line * zoom,
      family: face.family,
      codeFamily: faces.code.family,
      codeDrop: ruler.baselineOf(faces.code, size * zoom) - drawn,
      ink: inkOf(item.id),
    };
  }
}

function same(a: Words, b: Words): boolean {
  return a.text === b.text && JSON.stringify(a.marks) === JSON.stringify(b.marks);
}
