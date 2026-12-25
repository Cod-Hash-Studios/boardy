import { afterEach, expect, test } from "bun:test";
import { openEditor } from "@app/canvas/board-editor";
import type { PageChange as WireChange } from "@app/data/modules/boards/hooks";
import type { BoardNodeDTO, BoardObject } from "@app/types/modules/boards/dto";
import { boardObjectSchema } from "@app/types/modules/boards/dto";
import { ApiPageStore } from "../../../../src/modules/boards/api-page-store";
import { PageDrawings } from "../../../../src/modules/boards/canvas/page-drawings";
import { PageEditing } from "../../../../src/modules/boards/canvas/page-editing";
import { ranksOf } from "../../../../src/modules/boards/canvas/page-ranks";
import { storedOf } from "../../../../src/modules/boards/canvas/page-records";
import { unsigned } from "../../../../src/modules/boards/engine/changes";

/**
 * What the board's first engine wrote of a page (decision 0040): no field of decision 0036, words
 * beside their box and grouped with it, a drawing on a section and in none.
 */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [SECTION, BOX, WORDS] = [id(1), id(2), id(3)];
const points = [
  { x: 0, y: 0 },
  { x: 240, y: -80 },
];
const OLD: readonly BoardObject[] = [
  { kind: "shape", shape: "rectangle", fill: "#ffe58f", round: true, group: ["pay"] },
  { kind: "note", text: "Pay", group: ["pay"] },
  { kind: "note", text: "Titre", size: 36, font: "hand" },
  { kind: "note", text: "const a = 1", size: 16, font: "code" },
  { kind: "arrow", points, fromId: BOX, toId: WORDS },
  { kind: "arrow", points, fromId: null, toId: null, head: "none", width: 2, dash: "dotted" },
  { kind: "draw", points: [...points, { x: 12.3, y: 7.1 }], width: 4 },
  { kind: "draw", points, width: 2, unit: 16 },
  { kind: "shape", shape: "diamond", width: 4, unit: 64, dash: "dashed" },
  { kind: "shape", shape: "ellipse", locked: true, layer: -2 },
  { kind: "image", fileKey: "boards/b/a.png", url: "https://store.test/a?signed=1" },
  {
    kind: "image",
    fileKey: "boards/b/poster.webp",
    url: "https://store.test/poster?signed=1",
    video: { fileKey: "boards/b/film.mp4", url: "https://store.test/film?signed=1" },
  },
];

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

function open() {
  const own = { parentId: null, depth: 0, name: "", color: null, revision: 1 };
  const nodes: BoardNodeDTO[] = [
    { ...own, id: SECTION, kind: "zone", x: 0, y: 0, w: 4000, h: 4000, object: null },
    ...OLD.map((object, at): BoardNodeDTO => {
      const place = { x: 100 + at * 200, y: 300, w: 120, h: 60 };
      return { ...own, id: id(at + 2), kind: "object", ...place, object };
    }),
  ];
  const sent: WireChange[] = [];
  const page = { id: "page", boardId: "b", name: "Page", position: 0, far: null, revision: 1 };
  const store = new ApiPageStore(
    { ...page, nodes, screens: [] },
    (...all) => void sent.push(...all),
  );
  const editing = new PageEditing(store);
  const opened = openEditor({
    store: editing.store,
    newId: () => crypto.randomUUID(),
    names: { zone: "Zone", section: "Section" },
    followers: [editing.keepScreens],
  });
  editing.attach(opened.editor);
  closing.push(() => {
    editing.close();
    opened.close();
  });
  return { store, editing, editor: opened.editor, sent };
}

test("each drawing of an old board is one the API still takes, is drawn, and reads as it was stored", () => {
  const { store, editing } = open();
  const page = store.read();
  const { put } = new PageDrawings().changesTo(page, ranksOf(page), 0);
  expect(put.map(({ object }) => object.id)).toEqual(OLD.map((_, at) => id(at + 2)));
  for (const [at, old] of OLD.entries()) {
    expect(boardObjectSchema.parse(old)).toEqual(old);
    const item = editing.store.get(id(at + 2));
    if (item?.typeName !== "object") throw new Error("not a drawing");
    expect(storedOf(item)).toEqual(unsigned(old));
    expect(JSON.stringify(storedOf(item))).not.toContain("signed=");
  }
});

test("opening an old board writes nothing, and moving all of it writes places alone", async () => {
  const { store, editing, editor, sent } = open();
  await Promise.resolve();
  editing.write();
  expect(sent).toEqual([]);
  editor.select(OLD.flatMap((old, at) => (old.locked ? [] : id(at + 2))));
  editor.step(() =>
    editor.write(editor.selected().map((item) => ({ ...item, x: item.x + 10, y: item.y + 10 }))),
  );
  editing.write();
  // What lay on a section and in none is in it from the first time a hand places it (BRD-04).
  expect(new Set(sent.map(({ op }) => op))).toEqual(new Set(["move", "reparent"]));
  for (const [at, old] of OLD.entries())
    expect(store.read().nodes.get(id(at + 2))?.object).toEqual(old);
});
