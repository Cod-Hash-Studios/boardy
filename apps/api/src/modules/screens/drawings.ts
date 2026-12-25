import type { BoardObject, BoardTextMark } from "@app/types/modules/boards/dto";
import { extentOf } from "../boards";
import { escapeHtml } from "./markup";

/**
 * What is drawn on a page, texts, shapes, lines and placed images, as one plain SVG over a section's
 * image. From the page's own format of an object (`boardObjectSchema`), never the board's renderer's:
 * places, words and colours are exact, the hand-drawn stroke, its face, where a line of words ends and an
 * arrow's bends only near. It is made to
 * check a layout by, not to stand for the board.
 */

/** An object as its page holds it. */
export interface Drawn {
  id: string;
  object: BoardObject;
  color: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The board's ink on its light page, for what has no colour of its own. */
const INK = "#1b1b1f";
/** The section image's ground, which clears an arrow's line behind its label. */
const GROUND = "#f6f6f8";
/** A text's size when it names none, and its line's height, as the board sets them. */
const TEXT_SIZE = 20;
const LINE_HEIGHT = 1.25;
const FACES = {
  hand: "'Comic Neue','Comic Sans MS',cursive",
  plain: "Helvetica,Arial,sans-serif",
  code: "monospace",
};

/** The board's order, bottom first: by layer, then shapes, the larger under the smaller, then the rest. */
function order(a: Drawn, b: Drawn): number {
  const layer = (one: Drawn) => one.object.layer ?? 0;
  const level = (one: Drawn) => (one.object.kind === "shape" ? 0 : 1);
  return layer(a) - layer(b) || level(a) - level(b) || (level(a) === 0 ? b.w * b.h - a.w * a.h : 0);
}

/** What touches the frame, in the order it is drawn. */
export function drawingsOver(drawn: readonly Drawn[], frame: Frame): Drawn[] {
  return drawn
    .filter((one) => {
      const box = extentOf(one);
      return (
        box.right >= frame.x &&
        box.bottom >= frame.y &&
        box.left <= frame.x + frame.w &&
        box.top <= frame.y + frame.h
      );
    })
    .sort(order);
}

/** A text's lines, each cut at its marks and written their way; `width` wraps them, near enough. */
function wordsOf(text: string, marks: readonly BoardTextMark[] = [], width = Infinity): string[] {
  const lines: { from: number; to: number }[] = [];
  for (const { 0: line, index } of text.matchAll(/^.*$/gm)) {
    let from = index;
    let to = index;
    // Without its last spaces, which a run of them would be tried from each.
    for (const word of line.trimEnd().matchAll(/\s*\S+/g)) {
      const end = index + word.index + word[0].length;
      if (end - from > width && to > from) {
        lines.push({ from, to });
        from = end - word[0].trimStart().length;
      }
      to = end;
    }
    lines.push({ from, to });
  }
  return lines.map(({ from, to }) => {
    let at = from;
    let written = "";
    for (const mark of marks) {
      const [start, end] = [Math.max(at, mark.from), Math.min(to, mark.to)];
      if (start >= end) continue;
      written += `${escapeHtml(text.slice(at, start))}<tspan${styleOf(mark)}>${escapeHtml(text.slice(start, end))}</tspan>`;
      at = end;
    }
    return written + escapeHtml(text.slice(at, to));
  });
}

const styleOf = ({ bold, italic, strike, code, link }: BoardTextMark) =>
  [
    bold ? ' font-weight="700"' : "",
    italic ? ' font-style="italic"' : "",
    strike ? ' text-decoration="line-through"' : link ? ' text-decoration="underline"' : "",
    code ? ` font-family="${FACES.code}"` : "",
  ].join("");

/** A character's width, in sizes, as a drawing's words are wrapped by. */
const CHARACTER = 0.55;

/** Words about a point's height, their lines standing from `x` as they are aligned. */
function wordsAbout(
  at: { x: number; y: number },
  lines: readonly string[],
  { size, font, align }: { size: number; font: keyof typeof FACES; align: string },
  ink: string,
): string {
  const top = at.y - (lines.length * size * LINE_HEIGHT) / 2;
  const spans = lines.map(
    (line, index) =>
      `<tspan x="${at.x}" y="${top + size * (index * LINE_HEIGHT + 1)}">${line}</tspan>`,
  );
  const anchor = align === "center" ? "middle" : align;
  return `<text font-size="${size}" font-family="${FACES[font]}" fill="${ink}" text-anchor="${anchor}" style="white-space:pre">${spans.join("")}</text>`;
}

/** What a shape holds of its box, for its words: the largest its outline goes round. */
const ROOM = { rectangle: 1, ellipse: Math.SQRT1_2, diamond: 0.5 };
const MARGIN = 8;

function shapeWords(one: Drawn, object: Extract<BoardObject, { kind: "shape" }>, ink: string) {
  if (!object.text) return "";
  const { size = TEXT_SIZE, font = "plain", align = "center" } = object;
  const room = Math.max(0, one.w * ROOM[object.shape] - 2 * MARGIN);
  const side = { start: -0.5, center: 0, end: 0.5 }[align];
  return wordsAbout(
    { x: one.x + one.w / 2 + room * side, y: one.y + one.h / 2 },
    wordsOf(object.text, object.marks, Math.max(1, room / (size * CHARACTER))),
    { size, font, align },
    ink,
  );
}

type Point = { x: number; y: number };

/** The way an arrow goes, as straight lines: near its engine's own, which finds it past what is in the way. */
function wayOf(points: readonly Point[], route: "elbow" | "curve" | undefined): Point[] {
  if (!route) return [...points];
  return points.flatMap((to, index) => {
    const from = points[index - 1];
    if (!from) return [to];
    const level = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
    const half = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const [out, back] = level
      ? [
          { x: half.x, y: from.y },
          { x: half.x, y: to.y },
        ]
      : [
          { x: from.x, y: half.y },
          { x: to.x, y: half.y },
        ];
    if (route === "elbow") return [out, back, to];
    return Array.from({ length: CURVE_STEPS }, (_, step) => {
      const t = (step + 1) / CURVE_STEPS;
      const s = 1 - t;
      const on = (axis: "x" | "y") =>
        s ** 3 * from[axis] +
        3 * s * s * t * out[axis] +
        3 * s * t * t * back[axis] +
        t ** 3 * to[axis];
      return { x: on("x"), y: on("y") };
    });
  });
}
const CURVE_STEPS = 16;

/** The point a part of the way along. */
function alongOf(way: readonly Point[], part: number): Point {
  const lengths = way.map((to, index) => {
    const from = way[index - 1] ?? to;
    return Math.hypot(to.x - from.x, to.y - from.y);
  });
  let left = lengths.reduce((sum, one) => sum + one, 0) * part;
  for (const [index, to] of way.entries()) {
    const [from, length] = [way[index - 1], lengths[index] ?? 0];
    if (from && length >= left && length > 0) {
      const t = left / length;
      return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    }
    left -= length;
  }
  return way[way.length - 1] ?? { x: 0, y: 0 };
}

/** The chevron a line ends in, open as the board's, following its line's width. */
function headOf(points: readonly { x: number; y: number }[], width: number): string {
  const tip = points[points.length - 1] ?? { x: 0, y: 0 };
  // The last point apart from the tip: two at one place point nowhere.
  const from = [...points].reverse().find((one) => one.x !== tip.x || one.y !== tip.y);
  if (!from) return "";
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const length = Math.min(12 + 4 * width, Math.hypot(tip.x - from.x, tip.y - from.y) / 2);
  const side = (turn: number) =>
    `${tip.x - length * Math.cos(angle + turn)},${tip.y - length * Math.sin(angle + turn)}`;
  return `<polyline points="${side(0.4)} ${tip.x},${tip.y} ${side(-0.4)}"/>`;
}

function shapeOf(one: Drawn, object: Extract<BoardObject, { kind: "shape" }>): string {
  const { x, y, w, h } = one;
  const fill = `fill="${escapeHtml(object.fill ?? "none")}"`;
  if (object.shape === "ellipse")
    return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" ${fill}/>`;
  if (object.shape === "diamond")
    return `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}" ${fill}/>`;
  const radius = object.round ? Math.min(32, Math.min(w, h) / 4) : 0;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" ${fill}/>`;
}

function svgOf(one: Drawn, addressOf: (fileKey: string) => string | null): string {
  const { object, x, y, w, h } = one;
  const ink = escapeHtml(one.color ?? INK);
  if (object.kind === "note") {
    const size = object.size ?? TEXT_SIZE;
    const lines = wordsOf(object.text, object.marks).map(
      (line, index) =>
        `<tspan x="${x}" y="${y + size * (index * LINE_HEIGHT + 1)}">${line}</tspan>`,
    );
    return `<text font-size="${size}" font-family="${FACES[object.font ?? "plain"]}" fill="${ink}" style="white-space:pre">${lines.join("")}</text>`;
  }
  if (object.kind === "image") {
    const address = addressOf(object.fileKey);
    const place = `x="${x}" y="${y}" width="${w}" height="${h}"`;
    const picture = address
      ? `<image href="${escapeHtml(address)}" ${place} preserveAspectRatio="none"/>`
      : `<rect ${place} fill="rgba(120,120,140,.2)"/>`;
    if (!object.video) return picture;
    // A video shows its first frame: marked, or it would read as an image.
    const side = Math.min(w, h) / 6;
    const [cx, cy] = [x + w / 2, y + h / 2];
    return `${picture}<circle cx="${cx}" cy="${cy}" r="${side}" fill="rgba(0,0,0,.6)"/><path d="M${cx - side / 3},${cy - side / 2}L${cx + side / 2},${cy}L${cx - side / 3},${cy + side / 2}Z" fill="#fff"/>`;
  }
  const width = (object.width ?? 1) * (object.unit ?? 1);
  const dash = object.kind === "draw" ? undefined : object.dash;
  const gaps = dash
    ? ` stroke-dasharray="${dash === "dashed" ? `${8 + width} ${8 + width}` : `${width} ${6 + width}`}"`
    : "";
  const stroke = `stroke="${ink}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;
  if (object.kind === "shape")
    return `<g ${stroke}>${shapeOf(one, object).replace("/>", `${gaps}/>`)}</g>${shapeWords(one, object, ink)}`;
  const points = wayOf(
    object.points.map((point) => ({ x: x + point.x, y: y + point.y })),
    object.kind === "arrow" ? object.route : undefined,
  );
  const path = points.map((point) => `${point.x},${point.y}`).join(" ");
  const head = object.kind === "arrow" && object.head !== "none" ? headOf(points, width) : "";
  if (object.kind === "draw") return `<g ${stroke} fill="none"><polyline points="${path}"/></g>`;
  const tail = object.tail ? headOf([...points].reverse(), width) : "";
  const label = object.label?.text
    ? `<g style="paint-order:stroke" stroke="${GROUND}" stroke-width="6">${wordsAbout(
        alongOf(points, object.label.at ?? 0.5),
        wordsOf(object.label.text, object.label.marks),
        { size: TEXT_SIZE, font: "plain", align: "center" },
        ink,
      )}</g>`
    : "";
  return `<g ${stroke} fill="none"><polyline points="${path}"${gaps}/>${head}${tail}</g>${label}`;
}

/** A drawing turned about its middle, as the board shows it. */
function turnedSvg(one: Drawn, addressOf: (fileKey: string) => string | null): string {
  const svg = svgOf(one, addressOf);
  const angle = "angle" in one.object ? one.object.angle : undefined;
  if (!angle) return svg;
  return `<g transform="rotate(${angle} ${one.x + one.w / 2} ${one.y + one.h / 2})">${svg}</g>`;
}

/** The drawings as an SVG of the frame, in the page's coordinates; `addressOf` answers a file's. */
export function drawingsSvg(
  drawn: readonly Drawn[],
  frame: Frame,
  addressOf: (fileKey: string) => string | null,
): string {
  if (drawn.length === 0) return "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${frame.x} ${frame.y} ${frame.w} ${frame.h}" style="position:absolute;inset:0;width:100%;height:100%">${drawn.map((one) => turnedSvg(one, addressOf)).join("")}</svg>`;
}
