import { describe, expect, test } from "bun:test";
import { areaOf, pictureAreaOf } from "../../../../src/modules/boards/canvas/page-area";
import type { PageNode } from "../../../../src/modules/boards/engine/page-store";
import { placeholderPage } from "../../../../src/modules/boards/engine/placeholder-page";

const PAGE = placeholderPage({ screens: 1, sections: 1, previewUrl: () => "" });
const BOX = { x: 100, y: 200, w: 400, h: 100 };

const pageOf = (angle?: number) => {
  const [node] = PAGE.nodes.values();
  if (!node) throw new Error("a page with no section");
  const turned: PageNode = {
    ...node,
    ...BOX,
    kind: "object",
    object: { kind: "shape", shape: "rectangle", ...(angle ? { angle } : {}) },
  };
  return { nodes: new Map([[node.id, turned]]), screens: new Map() };
};

describe("the part of the board a page's picture shows", () => {
  test("is all it holds, with room around for the titles", () => {
    expect(areaOf(pageOf())).toEqual(BOX);
    expect(pictureAreaOf(pageOf())).toEqual({ x: 52, y: 152, w: 496, h: 196 });
  });

  test("holds what is turned as it is seen", () => {
    const area = areaOf(pageOf(90));
    expect(area?.x).toBeCloseTo(250);
    expect(area?.y).toBeCloseTo(50);
    expect(area?.w).toBeCloseTo(100);
    expect(area?.h).toBeCloseTo(400);
  });

  test("is none for an empty page", () => {
    expect(pictureAreaOf({ nodes: new Map(), screens: new Map() })).toBeNull();
  });
});
