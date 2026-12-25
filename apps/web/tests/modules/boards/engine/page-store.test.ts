import { describe, expect, it, mock } from "bun:test";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import { emptySnapshot } from "@/modules/boards/engine/page-store";
import { placeholderPage } from "@/modules/boards/engine/placeholder-page";

describe("the stand-in page store", () => {
  it("applies a batch at once: one revision, one notice, the same snapshot until then", () => {
    const store = new MemoryPageStore(emptySnapshot("p"));
    const first = store.read();
    expect(store.read()).toBe(first);
    const listener = mock(() => {});
    store.subscribe(listener);
    store.apply([
      {
        type: "node.create",
        node: {
          id: "z",
          kind: "zone",
          parentId: null,
          name: "Zone",
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          object: null,
        },
      },
      { type: "node.rename", id: "z", name: "Parcours client" },
    ]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.read()).not.toBe(first);
    expect([store.read().revision, store.read().nodes.get("z")?.name]).toEqual([
      1,
      "Parcours client",
    ]);
  });

  it("skips a change naming a node it does not hold, and applies the rest", () => {
    const store = new MemoryPageStore(emptySnapshot("p"));
    const result = store.apply([
      { type: "node.move", id: "gone", x: 1, y: 1 },
      {
        type: "node.create",
        node: {
          id: "n",
          kind: "object",
          parentId: null,
          name: "",
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          object: { kind: "shape", shape: "rectangle" },
        },
      },
    ]);
    expect(result.skipped.map((s) => [s.change.type, s.reason])).toEqual([
      ["node.move", "NOT_FOUND"],
    ]);
    expect(result.applied).toHaveLength(1);
  });

  it("notifies no one for a batch that changed nothing", () => {
    const store = new MemoryPageStore(emptySnapshot("p"));
    const listener = mock(() => {});
    store.subscribe(listener);
    store.apply([{ type: "screen.move", id: "nope", x: 0, y: 0 }]);
    expect([listener.mock.calls.length, store.read().revision]).toEqual([0, 0]);
  });
});

describe("the bench's placeholder page", () => {
  it("holds 500 screens and 660 sections, four levels deep, each screen in a section", () => {
    const snapshot = placeholderPage({ screens: 500, sections: 660 });
    const nodes = [...snapshot.nodes.values()];
    const sections = nodes.filter((n) => n.kind === "section");
    expect([snapshot.screens.size, sections.length]).toEqual([500, 660]);
    expect(Math.max(...sections.map((s) => s.depth))).toBe(4);
    const kinds = [...snapshot.screens.values()].map(
      (s) => snapshot.nodes.get(s.parentId ?? "")?.kind,
    );
    expect(new Set(kinds)).toEqual(new Set(["section"]));
  });

  it("places every child inside its parent", () => {
    const snapshot = placeholderPage({ screens: 120, sections: 165 });
    const inside = [...snapshot.nodes.values(), ...snapshot.screens.values()].filter((child) => {
      const parent = child.parentId ? snapshot.nodes.get(child.parentId) : null;
      return (
        !parent ||
        (child.x >= parent.x &&
          child.y >= parent.y &&
          child.x + child.w <= parent.x + parent.w &&
          child.y + child.h <= parent.y + parent.h)
      );
    });
    expect(inside.length).toBe(snapshot.nodes.size + snapshot.screens.size);
  });
});
