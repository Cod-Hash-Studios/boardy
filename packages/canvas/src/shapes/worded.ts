import { middleOf, type Point } from "../geometry/bounds";
import { turned } from "../geometry/geometry";
import {
  type Arrow,
  angleOf,
  type BoardItem,
  type Mark,
  type Note,
  type Shape,
} from "../model/board-item";
import { radians } from "../tools/outline";
import { heightFor, LINE_HEIGHT, type Measure, SIZE } from "./words";

/** What a person writes words on: a text, a shape, or an arrow, which wears them as its label. */
export type Worded = Arrow | Note | Shape;

export interface Words {
  readonly text: string;
  readonly marks: readonly Mark[];
}

/** How wide the words written this way are. */
export type MeasureOf = (look: {
  readonly marks?: readonly Mark[];
  readonly size?: number;
  readonly font?: "hand" | "code";
}) => Measure;

/** The height of a text's lines, in sizes, by its face: what the board's texts are already laid at. */
const LINES = { plain: 1.15, hand: 1.25, code: 1.2 } as const;

export function isWorded(item: BoardItem): item is Worded {
  return (
    item.typeName === "object" &&
    (item.kind === "note" || item.kind === "shape" || item.kind === "arrow")
  );
}

export function wordsOf(item: Worded): Words {
  const { text = "", marks = [] } = (item.kind === "arrow" ? item.label : item) ?? {};
  return { text, marks };
}

/** The height of a text's line, on the board. */
export function lineOf(note: Note): number {
  if (note.text !== "") return note.h / note.text.split("\n").length;
  return (note.size ?? SIZE) * LINES[note.font ?? "plain"];
}

/** The room an arrow's words take on its line. */
export function labelSizeOf({ label }: Arrow, measureOf: MeasureOf): { w: number; h: number } {
  if (!label) return { w: 0, h: 0 };
  return blockOf(label.text, SIZE * LINE_HEIGHT, measureOf({ marks: label.marks ?? [] }));
}

/**
 * The item saying these words. A text takes their size, and a shape grows down from `height`, its own
 * before it was written on, until they fit; both keep their top left corner where it is seen. With no
 * word, a shape and an arrow are bare.
 */
export function withWords(
  item: Worded,
  { text, marks }: Words,
  measureOf: MeasureOf,
  height = item.h,
): Worded {
  const marked = marks.length > 0 ? { marks } : {};
  if (item.kind === "arrow") {
    const { label, ...bare } = item;
    if (text === "") return bare;
    const at = label?.at === undefined ? {} : { at: label.at };
    return { ...bare, label: { text, ...marked, ...at } };
  }
  const { marks: _marks, text: _text, ...plain } = item;
  if (plain.kind === "note") {
    const note: Note = { ...plain, text, ...marked };
    return hung(item, { ...note, ...blockOf(text, lineOf(item as Note), measureOf(note)) });
  }
  const bare: Shape = { ...plain, h: height };
  if (text === "") return hung(item, bare);
  const shape: Shape = { ...bare, text, ...marked };
  return hung(item, { ...shape, h: heightFor(shape, measureOf(shape)) });
}

function blockOf(text: string, line: number, measure: Measure): { w: number; h: number } {
  let from = 0;
  let w = 1;
  const lines = text.split("\n");
  for (const one of lines) {
    if (one !== "") w = Math.max(w, measure(one, from));
    from += one.length + 1;
  }
  return { w, h: lines.length * line };
}

/** An item of another size, its top left corner seen where it was: it turns about its middle. */
function hung<T extends Note | Shape>(was: BoardItem, now: T): T {
  const angle = radians(angleOf(was));
  if (angle === 0 || (was.w === now.w && was.h === now.h)) return now;
  const from = middleOf(was);
  const corner: Point = { x: was.x, y: was.y };
  const [seen = corner] = turned([corner], angle, from);
  const half = { x: now.w / 2, y: now.h / 2 };
  const [way = half] = turned([half], angle, { x: 0, y: 0 });
  return { ...now, x: seen.x + way.x - half.x, y: seen.y + way.y - half.y };
}
