import { beforeEach, describe, expect, it } from "bun:test";
import type { NodeDraft, PageChange } from "@/modules/boards/engine/changes";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import {
  emptySnapshot,
  type PageSnapshot,
  type ScreenPlace,
} from "@/modules/boards/engine/page-store";
import { containerAt } from "@/modules/boards/engine/tree";

/**
 * BRD-03 and BRD-04 on the engine's own model: a zone holds sections, a
 * section holds sections, down to four levels, and what goes with one that leaves.
 */

const box = (
  id: string,
  kind: NodeDraft["kind"],
  parentId: string | null,
  x: number,
  y: number,
  w: number,
  h: number,
): NodeDraft => ({
  id,
  kind,
  parentId,
  name: id,
  x,
  y,
  w,
  h,
  object: kind === "object" ? { kind: "note", text: id } : null,
});

const screen = (id: string, parentId: string | null, x: number, y: number): ScreenPlace => ({
  id,
  parentId,
  name: id,
  x,
  y,
  w: 100,
  h: 200,
  url: null,
  previewUrl: null,
  version: "1",
  previewVersion: null,
  byAgent: false,
});

// Z ⊃ S1 ⊃ S2 ⊃ S3 ⊃ S4; screen A in S4, B in S2 beside S3; a note on S4, one far away.
const LEVELS: NodeDraft[] = [
  box("Z", "zone", null, 0, 0, 4000, 4000),
  box("S1", "section", "Z", 100, 100, 3000, 3000),
  box("S2", "section", "S1", 200, 200, 2000, 2000),
  box("S3", "section", "S2", 300, 300, 1500, 1500),
  box("S4", "section", "S3", 400, 400, 1000, 1000),
  box("note", "object", null, 600, 600, 50, 50),
  box("far", "object", null, 9000, 9000, 50, 50),
  // A second zone, three levels deep, to drop into.
  box("Y", "zone", null, 5000, 0, 3000, 3000),
  box("T1", "section", "Y", 5100, 100, 2500, 2500),
  box("T2", "section", "T1", 5200, 200, 2000, 2000),
  box("T3", "section", "T2", 5300, 300, 1500, 1500),
];

function page(): PageSnapshot {
  const start = emptySnapshot("page-1");
  const screens = new Map(start.screens);
  screens.set("A", screen("A", "S4", 500, 500));
  screens.set("B", screen("B", "S2", 1900, 1900));
  return { ...start, screens };
}

let store: MemoryPageStore;

beforeEach(() => {
  store = new MemoryPageStore(page());
  const result = store.apply(LEVELS.map((node): PageChange => ({ type: "node.create", node })));
  expect(result.skipped).toEqual([]);
});

const node = (id: string) => store.read().nodes.get(id);
const place = (id: string) => {
  const found = store.read().nodes.get(id) ?? store.read().screens.get(id);
  return found ? [found.x, found.y] : null;
};

describe("four levels of sections", () => {
  it("gives each level its parent's depth plus one, the zone 0", () => {
    expect(["Z", "S1", "S2", "S3", "S4"].map((id) => node(id)?.depth)).toEqual([0, 1, 2, 3, 4]);
  });

  it("refuses a fifth level", () => {
    const result = store.apply([
      { type: "node.create", node: box("S5", "section", "S4", 450, 450, 100, 100) },
    ]);
    expect(result.skipped.map((s) => s.reason)).toEqual(["SECTION_TOO_DEEP"]);
    expect(node("S5")).toBeUndefined();
  });

  it("finds the deepest container under a point, leaving out the one being moved", () => {
    expect(containerAt(store.read(), 450, 450)?.id).toBe("S4");
    expect(containerAt(store.read(), 1850, 1850)?.id).toBe("S2");
    expect(containerAt(store.read(), 450, 450, new Set(["S4"]))?.id).toBe("S3");
    expect(containerAt(store.read(), 9500, 9500)).toBeNull();
  });
});

describe("a section put in another", () => {
  it("takes its new parent's depth, and its subtree follows", () => {
    // S3 (holding S4) out of S2, into S1 beside it.
    store.apply([{ type: "node.reparent", id: "S3", parentId: "S1" }]);
    expect([node("S3")?.parentId, node("S3")?.depth, node("S4")?.depth]).toEqual(["S1", 2, 3]);
  });

  it("is refused where its subtree would go past four levels", () => {
    // S2 holds two levels; under T3 (depth 3) it would reach depth 6.
    const result = store.apply([{ type: "node.reparent", id: "S2", parentId: "T3" }]);
    expect(result.skipped.map((s) => s.reason)).toEqual(["SECTION_TOO_DEEP"]);
    expect(node("S2")?.parentId).toBe("S1");
  });

  it("is refused inside its own descendant", () => {
    const result = store.apply([{ type: "node.reparent", id: "S2", parentId: "S4" }]);
    expect(result.skipped.map((s) => s.reason)).toEqual(["PARENT_CYCLE"]);
  });

  it("is a zone once on the page, and a zone put in one its section, what it holds one level down", () => {
    expect(store.apply([{ type: "node.reparent", id: "S4", parentId: null }]).skipped).toEqual([]);
    expect([node("S4")?.kind, node("S4")?.depth]).toEqual(["zone", 0]);
    store.apply([
      { type: "node.create", node: box("W", "zone", null, 20000, 0, 600, 600) },
      { type: "node.create", node: box("W1", "section", "W", 20100, 100, 200, 200) },
    ]);
    expect(store.apply([{ type: "node.reparent", id: "W", parentId: "Z" }]).skipped).toEqual([]);
    expect([node("W")?.kind, node("W")?.depth, node("W1")?.depth]).toEqual(["section", 1, 2]);
  });
});

it("a drawing put in a section is in it, with no depth of its own", () => {
  const result = store.apply([{ type: "node.reparent", id: "note", parentId: "S4" }]);
  expect(result.skipped).toEqual([]);
  expect(node("note")).toMatchObject({ parentId: "S4", depth: 0 });
});

describe("removing a section", () => {
  it("removes what it holds, at every level, and leaves its siblings", () => {
    store.apply([{ type: "node.remove", id: "S3" }]);
    expect(["S3", "S4", "A"].map(place)).toEqual([null, null, null]);
    expect(place("B")).toEqual([1900, 1900]);
  });
});
