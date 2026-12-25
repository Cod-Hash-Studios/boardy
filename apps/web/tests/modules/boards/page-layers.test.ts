import { describe, expect, it } from "bun:test";
import type { BoardNodeDTO, BoardObject, ScreenPlaceDTO } from "@app/types/modules/boards/dto";
import {
  drawnKind,
  drawnWords,
  type PageLayer,
  pageLayersOf,
} from "@/modules/boards/components/page-layers";

const box = { x: 0, y: 0, w: 100, h: 100 };
const node = (id: string, more: Partial<BoardNodeDTO> = {}) =>
  ({
    ...{ id, kind: "object", parentId: null, depth: 0, name: "", ...box, object: null },
    ...{ color: null, revision: 1, ...more },
  }) as BoardNodeDTO;
const shape = (more: Partial<BoardObject> = {}) =>
  ({ kind: "shape", shape: "rectangle", ...more }) as BoardObject;
const screen = (id: string, more: Partial<ScreenPlaceDTO> = {}) =>
  ({ id, parentId: null, title: id, ...box, ...more }) as ScreenPlaceDTO;
const outline = (layers: readonly PageLayer[]): unknown[] =>
  layers.map(({ at, children }) => (children.length > 0 ? [at, outline(children)] : at));

describe("BRD-55: the page's layers", () => {
  it("hold each section with what is in it: sections, screens, then drawings, as a page is read", () => {
    const layers = pageLayersOf({
      nodes: [
        node("low", { object: shape(), y: 900 }),
        node("inner", { kind: "section", parentId: "zone", depth: 1 }),
        node("zone", { kind: "zone", y: 500 }),
        node("above", { kind: "zone" }),
        node("high", { object: shape(), y: 10 }),
        node("held", { object: shape(), parentId: "inner" }),
      ],
      screens: [
        screen("right", { x: 400 }),
        screen("left"),
        screen("inside", { parentId: "inner", y: 20 }),
      ],
    });
    expect(outline(layers)).toEqual([
      "above",
      ["zone", [["inner", ["inside", "held"]]]],
      "left",
      "right",
      "high",
      "low",
    ]);
  });

  it("say what each thing drawn is, the words written in it, and whether it is locked", () => {
    const arrow = { kind: "arrow", points: [], fromId: null, toId: null };
    const said = (object: BoardObject) => [drawnKind(object), drawnWords(object)];
    expect(said(shape({ shape: "diamond", text: " Payé\n ?  " }))).toEqual(["diamond", "Payé ?"]);
    expect(said({ ...arrow, label: { text: "Oui" } } as unknown as BoardObject)).toEqual([
      "arrow",
      "Oui",
    ]);
    expect(said({ ...arrow, head: "none" } as unknown as BoardObject)).toEqual(["line", ""]);
    const image = { kind: "image", fileKey: "k" } as const;
    expect(said(image)).toEqual(["image", ""]);
    expect(said({ ...image, video: { fileKey: "v" } })).toEqual(["video", ""]);
    const [first, second] = pageLayersOf({
      nodes: [node("a", { object: shape({ locked: true }) }), node("b", { object: shape(), x: 1 })],
      screens: [],
    });
    expect([first?.locked, second?.locked]).toEqual([true, false]);
  });
});
