import { expect, test } from "bun:test";
import { pathOf } from "../../src/arrows/arrows";
import type { BoardObject } from "../../src/model/board-item";
import { type Pictured, svgOf } from "../../src/render/drawing-svg";
import type { RunMeasure } from "../../src/render/drawing-words";
import type { Drawing, Faces, Frame, Screen } from "../../src/render/scene";
import { arrow, place, shape } from "../tools/boards";

const FACES: Faces = {
  plain: { family: "Helvetica, sans-serif" },
  hand: { family: "h" },
  code: { family: "c" },
};
const measure: RunMeasure = (text, _look, size) => (text.length * size) / 2;
const ruler = { measure, baselineOf: (_face: unknown, size: number) => size / 4 };

const drawing = (object: BoardObject, order = 0): Drawing => ({
  object,
  order,
  ink: 0x1b1b1f,
  wordsInk: 0x0000ff,
  ...(object.kind === "arrow" ? { path: pathOf(object, undefined, undefined) } : {}),
});
const written = (drawings: readonly Drawing[], more: Partial<Pictured> = {}) =>
  svgOf({ frames: [], screens: [], images: new Map(), ...more, drawings }, FACES, ruler) ?? "";
const tags = (svg: string, name: string) => svg.match(new RegExp(`<${name} [^>]*>`, "g")) ?? [];

test("a shape keeps its outline, its fill, its line and its words, which stay words", () => {
  const box = shape("a", place(100, 200, 200, 100), {
    width: 4,
    dash: "dashed",
    text: "Pay <now> & go",
  });
  const svg = written([drawing(box)]);
  const [path = ""] = tags(svg, "path");
  expect(path).toContain('d="M100 200L300 200L300 300L100 300Z"');
  expect(path).toContain('fill="#ff0000"');
  expect(path).toContain('stroke="#1b1b1f"');
  expect(path).toContain('stroke-dasharray="8 12"');
  // Drawn half a pixel wider, as a dash is on the board.
  expect(path).toContain('stroke-width="4.5"');
  expect(svg).toContain('font-family="Helvetica, sans-serif"');
  expect(svg).toContain(">Pay &lt;now&gt; &amp; go</text>");
  // No wider than what is drawn: its box and half its line.
  expect(svg).toContain('viewBox="97.75 197.75 204.5 104.5"');
  expect(svg).toContain('width="204.5" height="104.5"');
});

test("a shape's words turn with it, and a letter stands on its line", () => {
  const svg = written([
    drawing(shape("a", place(0, 0, 200, 100), { text: "ab", angle: 90, width: 2 })),
  ]);
  expect(svg).toContain('transform="rotate(90 100 50)"');
  // The middle of its line, and a quarter of its size under it.
  expect(tags(svg, "text")[0]).toContain('x="90" y="55"');
});

test("an arrow is its line and its heads, cut about its words", () => {
  const plain = { x: 300, y: 0 };
  const both = arrow("a", { x: 0, y: 0 }, plain, { tail: "arrow", dash: "dotted" });
  const drawn = tags(written([drawing(both)]), "path");
  expect(drawn).toHaveLength(3);
  // The heads of a dotted line are whole.
  expect(drawn.map((path) => path.includes("stroke-dasharray"))).toEqual([true, false, false]);
  expect(tags(written([drawing({ ...both, head: "none", tail: undefined })]), "path")).toHaveLength(
    1,
  );
  const labelled = { ...both, head: "none", tail: undefined, label: { text: "yes" } } as const;
  const svg = written([drawing(labelled)]);
  expect(tags(svg, "path")).toHaveLength(2);
  expect(svg).toContain(">yes</text>");
});

test("a pencil's stroke is filled between its two edges, as wide as it was pressed", () => {
  const stroke: BoardObject = {
    id: "s",
    typeName: "object",
    kind: "draw",
    parentId: null,
    color: null,
    ...place(40, 40, 50, 0),
    points: [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
    ],
    pressures: [0.2, 0.8],
  };
  const [path = ""] = tags(written([drawing(stroke)]), "path");
  expect(path).toContain('fill="#1b1b1f"');
  expect(path).not.toContain("stroke=");
  const [first, last] = [...path.matchAll(/A([\d.]+) /g)].map(([, r]) => Number(r));
  // Round at both ends: the last is the wider, and where it began, the first.
  expect(first).toBeGreaterThan(last ?? 0);
});

test("all is laid in the board's own order, a section and a screen by their names", () => {
  const frame: Frame = {
    id: "f",
    name: 'Parcours "client"',
    kind: "section",
    fill: 0xeeeeee,
    pill: 0,
    pillInk: 0,
    band: 0,
    order: 0,
    ...place(-50, -50, 500, 400),
  };
  const image: BoardObject = {
    id: "i",
    typeName: "object",
    kind: "image",
    fileKey: "k",
    parentId: null,
    color: null,
    ...place(10, 20, 30, 40),
  };
  const screen: Screen = {
    id: "s",
    name: "Accueil",
    nameEnd: 0,
    version: "1",
    pictures: [],
    order: 1,
    ...place(20, 30, 390, 844),
  };
  const parts = [drawing(shape("a", place(0, 0)), 3), drawing(image, 2)];
  const [of, png] = ["data:image/jpeg;base64,AA==", "data:image/png;base64,BB=="];
  const all = { frames: [frame], screens: [screen] };
  const svg = written(parts, {
    ...all,
    images: new Map([
      ["i", png],
      ["s", of],
    ]),
  });
  const order = ["<rect ", of, png, "<path "].map((one) => svg.indexOf(one));
  expect(order.every((at) => at > 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(svg).toContain('id="Parcours &quot;client&quot;"');
  expect(svg).toContain('<image id="Accueil" ');
  // One that could not be read is left out: its address is signed, and never leaves the board.
  expect(written(parts, all)).not.toContain("<image ");
});

test("nothing to draw writes nothing", () => {
  expect(written([])).toBe("");
});
