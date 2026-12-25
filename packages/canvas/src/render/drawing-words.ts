import { pointAlong } from "../arrows/path";
import { type Bounds, enclosing, middleOf, type Point } from "../geometry/bounds";
import { turned } from "../geometry/geometry";
import type { Mark } from "../model/board-item";
import { LINE_HEIGHT, SIZE, wordsIn } from "../shapes/words";
import { radians } from "../tools/outline";
import type { Drawing, Face, Faces, Run, Writing } from "./scene";

/** How wide words are in a look, in board pixels. */
export type RunMeasure = (
  text: string,
  look: Omit<Run, "text" | "x" | "y" | "w">,
  size: number,
) => number;

/** An object's words, and the box they are drawn in: its own place unturned, and its angle. */
export interface Written extends Bounds {
  readonly writing: Writing;
  readonly angle: number;
}

interface Line {
  readonly text: string;
  /** Where it begins in the whole text. */
  readonly from: number;
  readonly x: number;
  /** Its middle. */
  readonly y: number;
}

/** The words of a drawing, laid; `null` for one that has none. */
export function writtenOf(drawing: Drawing, faces: Faces, measure: RunMeasure): Written | null {
  const { object, wordsInk: ink } = drawing;
  if (object.kind === "note") {
    const lines = linesOf(object.text);
    const step = object.h / lines.length;
    return laid(
      lines.map((line, at) => ({ ...line, x: object.x, y: object.y + (at + 0.5) * step })),
      { size: object.size ?? SIZE, ink, face: faces[object.font ?? "plain"], ...object },
    );
  }
  if (object.kind === "shape") {
    const size = object.size ?? SIZE;
    const face = faces[object.font ?? "plain"];
    const look = { marks: object.marks, face, size };
    const lines = wordsIn(object, (part, from) => widthOf(part, from, look, faces, measure));
    const half = (size * LINE_HEIGHT) / 2;
    return laid(
      lines.map(({ text, from, x, y }) => ({ text, from, x, y: y + half })),
      { size, ink, face, ...object },
    );
  }
  const text = object.kind === "arrow" ? (object.label?.text ?? "") : "";
  if (object.kind !== "arrow" || !drawing.path || text === "") return null;
  const { marks, at = 0.5 } = object.label ?? {};
  const middle = pointAlong(drawing.path.points, at);
  const lines = linesOf(text);
  const look = { marks, face: faces.plain, size: SIZE };
  const top = middle.y - (lines.length * SIZE * LINE_HEIGHT) / 2;
  return laid(
    lines.map((line, index) => ({
      ...line,
      x: middle.x - widthOf(line.text, line.from, look, faces, measure) / 2,
      y: top + (index + 0.5) * SIZE * LINE_HEIGHT,
    })),
    { size: SIZE, ink, face: faces.plain, marks },
  );

  function laid(
    all: readonly Line[],
    look: { size: number; ink: number; face: Face; marks?: readonly Mark[]; angle?: number },
  ): Written | null {
    const runs: Run[] = [];
    for (const { text: line, from, x, y } of all) {
      let gone = x;
      for (const one of looksOf(line, from, look.marks ?? [], look.face, faces.code)) {
        const { text: _text, ...how } = one;
        const w = measure(one.text, how, look.size);
        runs.push({ ...one, x: gone, y, w });
        gone += w;
      }
    }
    // Room for what stands out of its letters' own width and line.
    const { size, angle = 0 } = look;
    const box = enclosing(
      runs.map(({ x, y, w }) => ({ x: x - size / 2, y: y - size, w: w + size, h: 2 * size })),
    );
    if (!box) return null;
    // Turned about the object's middle: so is the middle of its words, which then turn about it.
    const [middle] = turned([middleOf(box)], radians(angle), middleOf(object));
    const corner = middle ? { x: middle.x - box.w / 2, y: middle.y - box.h / 2 } : box;
    return {
      ...box,
      ...corner,
      angle,
      writing: {
        size,
        ink: look.ink,
        runs: runs.map((run) => ({ ...run, x: run.x - box.x, y: run.y - box.y })),
      },
    };
  }
}

/** How wide a part of a text is, `from` where it begins in the whole one, whose marks are given. */
export function widthOf(
  part: string,
  from: number,
  { marks, face, size }: { marks?: readonly Mark[]; face: Face; size: number },
  faces: Faces,
  measure: RunMeasure,
): number {
  const looks = looksOf(part, from, marks ?? [], face, faces.code);
  return looks.reduce((width, { text, ...look }) => width + measure(text, look, size), 0);
}

/** The address the words at a point of the board lead to. */
export function linkAt({ writing, angle, ...box }: Written, point: Point): string | null {
  const [at = point] = turned([point], -radians(angle), middleOf(box));
  const { x, y } = { x: at.x - box.x, y: at.y - box.y };
  const half = (writing.size * LINE_HEIGHT) / 2;
  const run = writing.runs.find(
    (one) => x >= one.x && x <= one.x + one.w && Math.abs(y - one.y) <= half,
  );
  return run?.link ?? null;
}

/** The box an arrow's words take on its line, a little air on each side. */
export function gapOf({ x, y, w, h, writing }: Written): Bounds {
  const { size } = writing;
  const air = size / 4;
  return { x: x + air, y: y + air, w: w - 2 * air, h: h - 2 * air };
}

function linesOf(text: string): { text: string; from: number }[] {
  let from = 0;
  return text.split("\n").map((line) => {
    const at = from;
    from += line.length + 1;
    return { text: line, from: at };
  });
}

/** A part of a text, cut where its look changes. */
function looksOf(
  part: string,
  from: number,
  marks: readonly Mark[],
  plain: Face,
  code: Face,
): Omit<Run, "x" | "y" | "w">[] {
  const to = from + part.length;
  const cuts = new Set([from, to]);
  for (const mark of marks) {
    for (const at of [mark.from, mark.to]) if (at > from && at < to) cuts.add(at);
  }
  const edges = [...cuts].sort((a, b) => a - b);
  return edges.slice(1).flatMap((end, index) => {
    const start = edges[index] ?? from;
    const on = marks.filter((mark) => mark.from <= start && mark.to >= end);
    const link = on.find((mark) => mark.link)?.link;
    return {
      text: part.slice(start - from, end - from),
      face: on.some((mark) => mark.code) ? code : plain,
      ...(on.some((mark) => mark.bold) ? { bold: true as const } : {}),
      ...(on.some((mark) => mark.italic) ? { italic: true as const } : {}),
      ...(on.some((mark) => mark.strike) ? { strike: true as const } : {}),
      ...(link === undefined ? {} : { link }),
    };
  });
}
