import { type Ink, inkOf } from "../freehand/ink";
import { type Bounds, enclosing, grown, middleOf, type Point } from "../geometry/bounds";
import { thicknessOf } from "../shapes/line-width";
import { dashOf, linesOfArrow, outlineOfShape } from "./drawing-cut";
import { gapOf, type Written, writtenOf } from "./drawing-words";
import { cornerOf } from "./frame-layer";
import type { Ruler } from "./ruler";
import type { Drawing, Faces, Frame, Screen } from "./scene";

/** A part of the board, to be written as SVG. */
export interface Pictured {
  readonly frames: readonly Frame[];
  readonly screens: readonly Screen[];
  readonly drawings: readonly Drawing[];
  /** What the screens and the images show, as `data:` addresses: one that is not here is left out. */
  readonly images: ReadonlyMap<string, string>;
}

type Still = Bounds & { readonly id: string; readonly angle?: number };

/** What is written of one thing, and the box it takes. */
interface Part {
  readonly svg: string;
  readonly box: Bounds | null;
}

/**
 * A part of the board as SVG, drawn as it is here at 100 %: a line stays a line and words stay
 * words, to be changed in whatever opens it. `null` where there is nothing to draw.
 */
export function svgOf(
  { frames, screens, drawings, images }: Pictured,
  faces: Faces,
  ruler: Pick<Ruler, "measure" | "baselineOf">,
): string | null {
  const all = [
    ...frames.map((frame) => ({ order: frame.order, ...partOfFrame(frame) })),
    ...screens.map((screen) => ({
      order: screen.order,
      ...partOfImage(screen, images, ` id="${escaped(screen.name)}"`),
    })),
    ...drawings.map((drawing) => {
      const words = writtenOf(drawing, faces, ruler.measure);
      const drawn = partOf(drawing, words, images);
      const box = enclosing([drawn.box, words].filter((one) => one !== null));
      return { order: drawing.order, svg: drawn.svg + textOf(words, ruler), box };
    }),
  ].sort((a, b) => a.order - b.order);
  const box = enclosing(all.flatMap((part) => part.box ?? []));
  if (!box) return null;
  const [w, h] = [box.w, box.h].map(short);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${short(box.x)} ${short(box.y)} ${w} ${h}" fill="none" stroke-linecap="round" stroke-linejoin="round">${all.map(({ svg }) => svg).join("")}</svg>`;
}

function partOfFrame(frame: Frame): Part {
  return {
    svg: `<rect id="${escaped(frame.name)}" ${placeOf(frame)} rx="${short(cornerOf(frame, 1))}" fill="${colour(frame.fill)}"/>`,
    box: frame,
  };
}

function partOfImage(still: Still, images: Pictured["images"], named = ""): Part {
  const href = images.get(still.id);
  if (!href) return { svg: "", box: null };
  return {
    svg: `<image${named} href="${href}" ${placeOf(still)} preserveAspectRatio="none"${turnOf(still, still.angle)}/>`,
    box: still,
  };
}

/** What is drawn of an object besides its words. */
function partOf(
  { object, ink, path }: Drawing,
  words: Written | null,
  images: Pictured["images"],
): Part {
  const half = thicknessOf(object.kind === "note" || object.kind === "image" ? {} : object) / 2;
  if (object.kind === "shape") {
    const outline = outlineOfShape(object).map(({ x, y }) => ({
      x: object.x + x,
      y: object.y + y,
    }));
    const svg = `<path d="${lineTo(outline)}Z" fill="${object.fill ?? "none"}"${strokeOf(object, ink)}/>`;
    return { svg, box: aboutAll([outline], object.dash ? dashOf(object).r : half) };
  }
  if (object.kind === "arrow" && path) {
    const { parts, heads } = linesOfArrow(object, path, words && gapOf(words));
    const drawn = (line: readonly Point[], look: Parameters<typeof strokeOf>[0]) =>
      `<path d="${lineTo(line)}"${strokeOf(look, ink)}/>`;
    const whole = { ...object, dash: undefined };
    return {
      svg: [
        ...parts.map((part) => drawn(part, object)),
        ...heads.map((head) => drawn(head, whole)),
      ].join(""),
      box: aboutAll([...parts, ...heads], half),
    };
  }
  if (object.kind === "draw") {
    const line = inkOf(object).map((one) => ({ ...one, x: object.x + one.x, y: object.y + one.y }));
    const widest = line.reduce((most, { r }) => Math.max(most, r), 0);
    return { svg: strokeEdge(line, ink), box: aboutAll([line], widest) };
  }
  return object.kind === "image" ? partOfImage(object, images) : { svg: "", box: null };
}

/** Words, each run on its own line and in its own look. */
function textOf(words: Written | null, ruler: Pick<Ruler, "baselineOf">): string {
  if (!words) return "";
  const { size, ink, runs } = words.writing;
  const lines = runs.map(({ text, x, y, face, bold, italic, strike, link }) => {
    const look = [
      bold ? ' font-weight="700"' : "",
      italic ? ' font-style="italic"' : "",
      strike || link
        ? ` text-decoration="${[strike && "line-through", link && "underline"].filter(Boolean).join(" ")}"`
        : "",
    ].join("");
    const at = { x: words.x + x, y: words.y + y + ruler.baselineOf(face, size) };
    // Its spaces are the ones typed: two of them are not one.
    return `<text x="${short(at.x)}" y="${short(at.y)}" font-family="${escaped(face.family)}"${look} xml:space="preserve">${escaped(text)}</text>`;
  });
  return `<g fill="${colour(ink)}" font-size="${size}"${turnOf(words, words.angle)}>${lines.join("")}</g>`;
}

function strokeOf(item: Parameters<typeof dashOf>[0], ink: number): string {
  const { on, off, r } = dashOf(item);
  const [width, dashes] = item.dash
    ? [2 * r, ` stroke-dasharray="${on} ${off}"`]
    : [thicknessOf(item), ""];
  return ` stroke="${colour(ink)}" stroke-width="${short(width)}"${dashes}`;
}

/** A pencil's line, wider here than there: out along one of its edges, back along the other. */
function strokeEdge(line: readonly Ink[], ink: number): string {
  const [first, last] = [line[0], line.at(-1)];
  if (!first || !last) return "";
  const edge = (side: 1 | -1) =>
    line.flatMap((spot, at) => {
      // Square to the line that comes to it and to the one that leaves it: a bend keeps its width.
      const ways = [line[at - 1], line[at + 1]].flatMap((other, after) =>
        other ? [wayFrom(after ? spot : other, after ? other : spot)] : [],
      );
      const all = ways.length > 0 ? ways : [{ x: 1, y: 0 }];
      return all.map(({ x, y }) => ({
        x: spot.x - side * y * spot.r,
        y: spot.y + side * x * spot.r,
      }));
    });
  const [out, back] = [edge(-1), edge(1).reverse()];
  const round = (r: number, to: Point | undefined) =>
    to ? `A${short(r)} ${short(r)} 0 0 1 ${pointOf(to)}` : "";
  return `<path d="${lineTo(out)}${round(last.r, back[0])}${lineTo(back).replace("M", "L")}${round(first.r, out[0])}Z" fill="${colour(ink)}"/>`;
}

function wayFrom(from: Point, to: Point): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

/** The box about these lines, drawn so wide on each side. */
function aboutAll(lines: readonly (readonly Point[])[], by: number): Bounds | null {
  const box = enclosing(lines.flat().map(({ x, y }) => ({ x, y, w: 0, h: 0 })));
  return box && grown(box, by);
}

const placeOf = ({ x, y, w, h }: Bounds) =>
  `x="${short(x)}" y="${short(y)}" width="${short(w)}" height="${short(h)}"`;

function turnOf(box: Bounds, angle = 0): string {
  return angle === 0 ? "" : ` transform="rotate(${short(angle)} ${pointOf(middleOf(box))})"`;
}

const lineTo = (points: readonly Point[]) => `M${points.map(pointOf).join("L")}`;
const pointOf = ({ x, y }: Point) => `${short(x)} ${short(y)}`;
/** To a hundredth of a pixel of the board. */
const short = (value: number) => Math.round(value * 100) / 100 + 0;
const colour = (value: number) => `#${value.toString(16).padStart(6, "0")}`;

const ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
/** Written as it is read; what no XML may hold becomes a space. */
const escaped = (text: string) =>
  text.replace(/\p{Cc}/gu, " ").replace(/[&<>"]/g, (one) => ENTITIES[one] ?? one);
