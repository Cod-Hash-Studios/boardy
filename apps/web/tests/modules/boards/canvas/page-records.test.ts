import { expect, test } from "bun:test";
import type { BoardObject } from "@app/types/modules/boards/dto";
import { ApiPageStore } from "../../../../src/modules/boards/api-page-store";
import { keptFrom, recordOf } from "../../../../src/modules/boards/canvas/page-records";
import type { PageNode, PageSnapshot } from "../../../../src/modules/boards/engine/page-store";

const PLACE = { parentId: null, depth: 0, name: "", color: null, x: 0, y: 0, w: 400, h: 300 };

/** A page as a read of it gives it, each object in it made anew. */
function readOf(nodes: { id: string; object: BoardObject | null; [more: string]: unknown }[]) {
  const all = nodes.map((node) => ({
    ...{ ...PLACE, kind: node.object ? ("object" as const) : ("section" as const), revision: 1 },
    ...structuredClone(node),
  }));
  const page = { id: "page", boardId: "b", name: "Page", position: 0, far: null, revision: 1 };
  return new ApiPageStore({ ...page, nodes: all, screens: [] }, () => {}).read();
}
const at = (page: PageSnapshot, id: string) => page.nodes.get(id) as PageNode;

const points = [
  { x: 0, y: 0 },
  { x: 90, y: 40 },
];
const line = (more = {}): BoardObject => ({
  kind: "arrow",
  points,
  fromId: "zone",
  toId: null,
  ...more,
});
const image = (url: string): BoardObject => ({ kind: "image", fileKey: "f", url });

test("of a page read again, what did not change is the very object it was, and that alone", () => {
  const page = (more: { x?: number; to?: BoardObject; url?: string } = {}) =>
    readOf([
      { id: "zone", object: null, name: "Zone" },
      { id: "line", object: more.to ?? line() },
      { id: "moved", object: line(), x: more.x ?? 0 },
      { id: "image", object: image(more.url ?? "/f?signed=1") },
    ]);
  const before = page();
  const sameAs = (read: PageSnapshot) => {
    const kept = keptFrom(before, read);
    expect(kept).toEqual(read);
    return [...kept.nodes.keys()].filter((id) => at(kept, id) === at(before, id));
  };
  expect(sameAs(page())).toEqual(["zone", "line", "moved", "image"]);
  expect(sameAs(page({ x: 5 }))).toEqual(["zone", "line", "image"]);
  // A field more, one less, one far down: each is a change.
  expect(sameAs(page({ to: line({ head: "none" }) }))).toEqual(["zone", "moved", "image"]);
  expect(sameAs(page({ to: line({ points: [...points, { x: 1, y: 1 }] }) }))).toEqual([
    ...["zone", "moved", "image"],
  ]);
  // An image's address holds for a while: the new one is kept.
  expect(sameAs(page({ url: "/f?signed=2" }))).toEqual(["zone", "line", "moved"]);
});

test("a loose drawing is in the deepest open section under it, each page read by itself", () => {
  const page = (locked: boolean) =>
    readOf([
      { id: "zone", object: null, w: 900, h: 900 },
      { id: "in", object: null, parentId: "zone", depth: 1, ...(locked ? { locked } : {}) },
      { id: "note", object: { kind: "note", text: "words" }, x: 10, y: 10, w: 50, h: 20 },
      { id: "long", object: line(), x: 380, y: 10, w: 90, h: 40 },
    ]);
  for (const locked of [false, true, false]) {
    const read = page(locked);
    const holderOf = (id: string) => recordOf(at(read, id), read)?.parentId;
    expect([holderOf("note"), holderOf("long")]).toEqual([locked ? "zone" : "in", "zone"]);
  }
});
