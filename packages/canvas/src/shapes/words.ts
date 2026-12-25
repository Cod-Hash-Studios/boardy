import { type Bounds, middleOf } from "../geometry/bounds";
import type { Shape } from "../model/board-item";
import { charactersOf } from "../render/writing";
import { thicknessOf } from "./line-width";

/** A text's size when it names none, and the height of its lines, in sizes. */
export const SIZE = 20;
export const LINE_HEIGHT = 1.25;
/** Between a shape's line and its words, in board pixels; a small shape gives an eighth of its side. */
const PADDING = 8;
/**
 * Where a line may end, as a browser ends one: after a word, a hyphen inside one, or a Chinese or a
 * Japanese character and what closes it.
 */
const WORDS =
  /\s*(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}][\p{Pe}\p{Pf}\p{Po}]*|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}-]+-+(?=\p{L})|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+)/gu;

/**
 * How wide a part of the shape's text is, in board pixels, at its size and in its face. `from` is
 * where the part begins in the text, for who writes its marks wider.
 */
export type Measure = (part: string, from: number) => number;

/** One line of a shape's words, its top left corner and its width as the shape is unturned. */
export interface WordsLine {
  readonly text: string;
  /** Where it begins in the shape's text: its marks are found from there. */
  readonly from: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
}

/** A shape as its words are laid in it. */
type Lettered = Pick<
  Shape,
  "x" | "y" | "w" | "h" | "shape" | "width" | "unit" | "text" | "size" | "align"
>;

/** What of a shape's side the largest box in its outline has. */
const PART = { rectangle: 1, ellipse: Math.SQRT1_2, diamond: 0.5 } as const;

/** The box a shape's words are held in, unturned: the largest its outline goes round, less a margin. */
export function wordsBox(shape: Lettered): Bounds {
  const part = PART[shape.shape];
  const margin = Math.min(PADDING, shape.w / 8, shape.h / 8) + thicknessOf(shape) / 2;
  const w = Math.max(0, shape.w * part - 2 * margin);
  const h = Math.max(0, shape.h * part - 2 * margin);
  const middle = middleOf(shape);
  return { x: middle.x - w / 2, y: middle.y - h / 2, w, h };
}

/**
 * A shape's words, in lines as wide as its box at most, about its middle; those it has no height
 * for are left out, and the last one ends in an ellipsis. A turned shape turns them with it, about
 * its own middle.
 */
export function wordsIn(shape: Lettered, measure: Measure): WordsLine[] {
  const text = shape.text ?? "";
  const box = wordsBox(shape);
  const height = (shape.size ?? SIZE) * LINE_HEIGHT;
  const room = Math.floor(box.h / height);
  if (text === "" || room === 0 || box.w === 0) return [];
  const lines: Line[] = [];
  let cut = false;
  for (const line of linesOf(text, box.w, measure)) {
    cut = lines.length === room;
    if (cut) break;
    lines.push(line);
  }
  const top = box.y + (box.h - lines.length * height) / 2;
  const side = { start: 0, center: 0.5, end: 1 }[shape.align ?? "center"];
  return lines.map(({ from, to }, at) => {
    let part = text.slice(from, to);
    if (cut && at === room - 1) part = shortened(part, (one) => measure(one, from) <= box.w);
    const w = part === "" ? 0 : measure(part, from);
    return { text: part, from, x: box.x + (box.w - w) * side, y: top + at * height, w };
  });
}

/** The height a shape needs to show all its words, its own where they fit. */
export function heightFor(shape: Shape, measure: Measure): number {
  let { h } = shape;
  // A small shape's margin grows with it: its lines may then be cut again.
  for (let tries = 0; tries < 4; tries++) {
    const box = wordsBox({ ...shape, h });
    if (box.w === 0) return shape.h;
    const lines = [...linesOf(shape.text ?? "", box.w, measure)].length;
    const words = lines * (shape.size ?? SIZE) * LINE_HEIGHT;
    if (words <= box.h) return h;
    h = Math.ceil((words + 2 * PADDING + thicknessOf(shape)) / PART[shape.shape]);
  }
  return h;
}

interface Line {
  readonly from: number;
  readonly to: number;
}

/** The lines of a text, each made when it is asked for: a long text is read as far as it shows. */
function* linesOf(text: string, width: number, measure: Measure): Generator<Line> {
  let start = 0;
  for (const paragraph of text.split("\n")) {
    let from = start;
    let to = start;
    for (const word of paragraph.matchAll(WORDS)) {
      const end = start + word.index + word[0].length;
      if (measure(text.slice(from, end), from) > width) {
        if (to > from) yield { from, to };
        from = end - word[0].trimStart().length;
        to = from;
        // Wider than a line by itself: it goes on wherever a line is full.
        for (const character of charactersOf(text.slice(from, end))) {
          if (to > from && measure(text.slice(from, to + character.length), from) > width) {
            yield { from, to };
            from = to;
          }
          to += character.length;
        }
      }
      to = end;
    }
    yield { from, to };
    start += paragraph.length + 1;
  }
}

/** The beginning of a line and an ellipsis; the ellipsis alone where nothing more fits. */
function shortened(line: string, fits: (text: string) => boolean): string {
  const kept = charactersOf(line);
  while (kept.length > 0 && !fits(`${kept.join("").trimEnd()}…`)) kept.pop();
  return `${kept.join("").trimEnd()}…`;
}
