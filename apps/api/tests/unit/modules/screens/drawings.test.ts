import { describe, expect, it } from "bun:test";
import type { BoardObject } from "@app/types/modules/boards/dto";
import { type Drawn, drawingsOver, drawingsSvg } from "../../../../src/modules/screens/drawings";

const at = (id: string, object: BoardObject, more: Partial<Drawn> = {}): Drawn => ({
  id,
  object,
  color: null,
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  ...more,
});
const note = (text: string): BoardObject => ({ kind: "note", text });
const line = (dx: number, dy: number): BoardObject => ({
  kind: "arrow",
  points: [
    { x: 0, y: 0 },
    { x: dx, y: dy },
  ],
  fromId: null,
  toId: null,
});
const frame = { x: 0, y: 0, w: 1000, h: 800 };
const none = () => null;

describe("what is drawn over a section's screens", () => {
  it("keeps what touches the frame, an arrow by its points, and nothing else", () => {
    const kept = drawingsOver(
      [
        at("inside", note("a"), { x: 10, y: 10 }),
        at("astride", note("b"), { x: 950, y: 10 }),
        at("outside", note("c"), { x: 1200, y: 10 }),
        // Starts right of the frame and runs into it.
        at("back", line(-300, 0), { x: 1100, y: 100, w: 300, h: 0 }),
        // Starts right of the frame and runs away from it.
        at("away", line(300, 0), { x: 1100, y: 100, w: 300, h: 0 }),
        // Beside the frame, and turned into it.
        at(
          "turned",
          { kind: "shape", shape: "rectangle", angle: 90 },
          { x: 1010, y: 300, w: 20, h: 200 },
        ),
      ],
      frame,
    );
    expect(kept.map((one) => one.id).sort()).toEqual(["astride", "back", "inside", "turned"]);
  });

  it("orders them as the board does: by layer, the larger shape under the smaller, texts above", () => {
    const shape: BoardObject = { kind: "shape", shape: "rectangle" };
    const kept = drawingsOver(
      [
        at("front", { ...shape, layer: 1 }),
        at("text", note("a")),
        at("small", shape),
        at("large", shape, { w: 400, h: 400 }),
      ],
      frame,
    );
    expect(kept.map((one) => one.id)).toEqual(["large", "small", "text", "front"]);
  });

  it("writes a person's words as words: no tag, no attribute comes out of a text", () => {
    const svg = drawingsSvg(
      [at("x", note(`</text><script>alert("1")</script>\nà & <b>`))],
      frame,
      none,
    );
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("<b>");
    expect(svg.match(/<tspan/g)).toHaveLength(2);
  });

  it("draws each kind: a fill, a dash, a head or none, an image at its address, a video marked", () => {
    const svg = (object: BoardObject, more: Partial<Drawn> = {}) =>
      drawingsSvg([at("x", object, more)], frame, (key) => `https://files/${key}`);
    expect(svg({ kind: "shape", shape: "rectangle", fill: "#ffcc00", round: true })).toMatch(
      /<rect [^>]*rx="[1-9][^>]*fill="#ffcc00"/,
    );
    expect(svg({ kind: "shape", shape: "ellipse" })).toMatch(/<ellipse [^>]*fill="none"/);
    expect(svg({ kind: "shape", shape: "diamond", dash: "dashed" })).toMatch(
      /<polygon [^>]*stroke-dasharray/,
    );
    expect(svg(line(100, 0), { color: "#ff0000" })).toMatch(/stroke="#ff0000"/);
    expect(svg(line(100, 0)).match(/<polyline/g)).toHaveLength(2);
    expect(svg({ ...line(100, 0), head: "none" } as BoardObject).match(/<polyline/g)).toHaveLength(
      1,
    );
    const image: BoardObject = { kind: "image", fileKey: "k1" };
    expect(svg(image)).toContain('href="https://files/k1"');
    expect(svg(image)).not.toContain("<path");
    expect(svg({ ...image, video: { fileKey: "k2" } })).toContain("<path");
    // Turned about its middle; a shape's words inside it, a part of them bold.
    expect(svg({ ...image, angle: 30 })).toContain('<g transform="rotate(30 50 25)">');
    const words = svg({
      kind: "shape",
      shape: "rectangle",
      text: "Le <prix>",
      align: "end",
      marks: [{ from: 3, to: 9, bold: true }],
    });
    expect(words).toMatch(/text-anchor="end"/);
    expect(words).toContain('<tspan font-weight="700">&#60;prix&#62;</tspan>');
    // A head at each end; an elbow of level and upright lines; its label.
    const arrow = { ...line(100, 60), tail: "arrow", label: { text: "oui" } } as BoardObject;
    expect(svg(arrow).match(/<polyline/g)).toHaveLength(3);
    expect(svg(arrow)).toContain(">oui</tspan>");
    expect(svg({ ...arrow, route: "elbow" } as BoardObject)).toContain("0,0 50,0 50,60 100,60");
    expect(svg({ ...arrow, route: "curve" } as BoardObject)).toMatch(
      /points="0,0 [^"]{60,}100,60"/,
    );
    // Its file gone, its place is still shown.
    expect(drawingsSvg([at("x", image)], frame, none)).toContain("<rect");
  });
});
