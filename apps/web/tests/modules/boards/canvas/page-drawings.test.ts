import { describe, expect, test } from "bun:test";
import type { Drawing } from "@app/canvas/render/scene";
import type { BoardObject } from "@app/types/modules/boards/dto";
import fc from "fast-check";
import { PageDrawings } from "../../../../src/modules/boards/canvas/page-drawings";
import { ranksOf } from "../../../../src/modules/boards/canvas/page-ranks";
import type { PageNode, PageSnapshot } from "../../../../src/modules/boards/engine/page-store";

const INK = 0x222222;

const node = (id: string, more: Partial<PageNode>): PageNode => ({
  id,
  kind: "object",
  parentId: null,
  depth: 0,
  name: "",
  object: null,
  x: 0,
  y: 0,
  w: 100,
  h: 40,
  ...more,
});
const drawn = (id: string, object: BoardObject, more: Partial<PageNode> = {}) =>
  node(id, { object, ...more });
const card = (id: string, fill: string, more: Partial<PageNode> = {}) =>
  drawn(id, { kind: "shape", shape: "rectangle", fill }, { w: 300, h: 200, ...more });
const note = (id: string, more: Partial<PageNode> = {}) =>
  drawn(id, { kind: "note", text: "words" }, more);

const pageOf = (...nodes: PageNode[]): PageSnapshot => ({
  ...({ id: "page", name: "page" } as unknown as PageSnapshot),
  nodes: new Map(nodes.map((one) => [one.id, one])),
  screens: new Map(),
});

function told() {
  const drawings = new PageDrawings();
  return (page: PageSnapshot, ink = INK) => drawings.changesTo(page, ranksOf(page), ink);
}

test("one pile: a section, then what it holds, then what is over it, whatever its kind", () => {
  const screen = { id: "screen", name: "s", parentId: "low", x: 0, y: 0, w: 10, h: 10 };
  const page = pageOf(
    note("note", { parentId: "low" }),
    card("small", "#ffffff", { w: 20, h: 20, parentId: "low" }),
    card("large", "#ffffff", { parentId: "low" }),
    node("high", { kind: "zone", w: 50, h: 50 }),
    node("low", { kind: "zone", w: 500, h: 500 }),
  );
  const screens = new Map([["screen", screen as unknown as never]]);
  const order = [...ranksOf({ ...page, screens })].sort(([, a], [, b]) => a - b);
  expect(order.map(([id]) => id)).toEqual(["low", "screen", "large", "small", "note", "high"]);
});

describe("a page's drawings", () => {
  test("words with no colour take the ink that reads on the topmost shape under them", () => {
    const inks = (page: PageSnapshot) =>
      new Map(told()(page).put.map(({ object, wordsInk }) => [object.id, wordsInk]));
    expect(inks(pageOf(note("a"))).get("a")).toBe(INK);
    expect(inks(pageOf(note("a"), card("under", "#101010"))).get("a")).toBe(0xffffff);
    expect(inks(pageOf(note("a", { color: "#ff0000" }), card("under", "#101010"))).get("a")).toBe(
      0xff0000,
    );
    const small = card("over", "#fafafa", { w: 120, h: 50 });
    expect(inks(pageOf(note("a"), small, card("under", "#101010"))).get("a")).toBe(0);
  });

  test("a shape brought over words is not what they read on", () => {
    const change = told();
    const text = note("a");
    const under = (layer: number) =>
      card("c", "#101010", {
        w: 60,
        object: { kind: "shape", shape: "rectangle", fill: "#101010", layer },
      });
    const inkOf = (page: PageSnapshot) =>
      change(page).put.find(({ object }) => object.id === "a")?.wordsInk;
    expect(inkOf(pageOf(text, under(0)))).toBe(0xffffff);
    expect(inkOf(pageOf(text, under(1)))).toBe(INK);
  });

  test("an image whose file is gone has no picture to ask for", () => {
    const image = drawn("image", { kind: "image", fileKey: "f", url: "" });
    expect(told()(pageOf(image)).put.map(({ pictures }) => pictures)).toEqual([[]]);
  });

  test("a shape moved away gives its words back the board's ink, and touches no other", () => {
    const change = told();
    const [text, other] = [note("a"), note("b", { x: 5000 })];
    change(pageOf(text, other, card("c", "#101010")));
    const { put, removed } = change(pageOf(text, other, card("c", "#101010", { x: 2000 })));
    expect(put.map(({ object, wordsInk }) => [object.id, wordsInk])).toEqual([
      ["a", INK],
      ["c", 0xffffff],
    ]);
    expect(removed).toEqual([]);
  });

  test("a page read again, its addresses signed anew, changes nothing", () => {
    const change = told();
    const read = (signed: string) =>
      pageOf(
        note("a"),
        drawn("line", {
          kind: "arrow",
          points: [
            { x: 0, y: 0 },
            { x: 50, y: 9 },
          ],
          fromId: "a",
          toId: null,
        }),
        drawn("image", { kind: "image", fileKey: "f", url: `/f?signed=${signed}` }),
      );
    expect(change(read("1")).put.map(({ object }) => object.id)).toEqual(["a", "line", "image"]);
    expect(change(read("2"))).toEqual({ put: [], removed: [] });
    expect(change(pageOf(note("a"))).removed).toEqual(["line", "image"]);
  });

  test("one moved is told alone, its points the very ones it had: it is not cut again", () => {
    const change = told();
    const stroke = (x: number) =>
      drawn(
        "stroke",
        {
          kind: "draw",
          points: [
            { x: 0, y: 0 },
            { x: 9, y: 9 },
          ],
        },
        { x },
      );
    const [before] = change(pageOf(stroke(0), note("a", { x: 900 }))).put;
    const { put } = change(pageOf(stroke(30), note("a", { x: 900 })));
    expect(put.length).toBe(1);
    const pointsOf = (one = before) => (one?.object.kind === "draw" ? one.object.points : null);
    expect(pointsOf(put[0]) === pointsOf(before)).toBe(true);
  });

  test("another theme's ink repaints what wears it", () => {
    const change = told();
    const page = pageOf(note("a"), note("b", { color: "#ff0000" }));
    change(page);
    expect(change(page, 0xeeeeee).put.map(({ object }) => object.id)).toEqual(["a"]);
  });
});

const FILLS = ["#101010", "#ffffff"];
const some = fc.record({
  id: fc.integer({ min: 0, max: 11 }),
  kind: fc.constantFrom("note", "shape", "arrow", "image", "gone"),
  at: fc.integer({ min: 0, max: 3 }),
  look: fc.integer({ min: 0, max: 2 }),
  layer: fc.integer({ min: 0, max: 1 }),
});

test("whatever changed from one read to the next, what is drawn is what a first read draws", () => {
  fc.assert(
    fc.property(fc.array(fc.array(some, { maxLength: 4 }), { maxLength: 12 }), (reads) => {
      const nodes = new Map<string, PageNode>();
      const change = told();
      const held = new Map<string, Drawing>();
      for (const [read, changed] of reads.entries()) {
        for (const { id: nth, kind, at, look, layer } of changed) {
          const id = `n${nth}`;
          const place = { x: 60 * at, color: look === 2 ? "#ff0000" : null };
          const points = [
            { x: 0, y: 0 },
            { x: 80, y: 10 + look },
          ];
          if (kind === "gone") nodes.delete(id);
          else if (kind === "shape") nodes.set(id, card(id, FILLS[look] ?? "", place));
          else if (kind === "note")
            nodes.set(id, drawn(id, { kind, text: `words ${look}`, layer }, place));
          else if (kind === "arrow") {
            const [fromId, toId] = [`n${(nth + 1) % 12}`, look ? `n${(nth + 5) % 12}` : null];
            nodes.set(id, drawn(id, { kind, points, fromId, toId }, place));
          } else {
            const url = `/f?signed=${read}`;
            nodes.set(id, drawn(id, { kind, fileKey: `f${look}`, url }, place));
          }
        }
        const page = pageOf(...nodes.values());
        const { put, removed } = change(page);
        for (const id of removed) held.delete(id);
        for (const one of put) held.set(one.object.id, one);
        // An image keeps the address it was first read at.
        const plain = (all: Iterable<Drawing>) =>
          [...all]
            .map(({ pictures, object, ...one }) => ({
              ...{ ...one, pictures: pictures?.length },
              object: object.kind === "image" ? { ...object, url: "" } : object,
            }))
            .sort((a, b) => a.object.id.localeCompare(b.object.id));
        expect(plain(held.values())).toEqual(plain(told()(page).put));
      }
    }),
  );
});
