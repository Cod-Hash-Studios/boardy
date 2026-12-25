import { expect, test } from "bun:test";
import type { BoardItem } from "@app/canvas/model/board-item";
import type { Diff } from "@app/canvas/model/diff";
import { Ranks } from "../../../../src/modules/boards/canvas/ranks";

const screen = (id: string, more: Partial<BoardItem> = {}) =>
  ({
    ...{ id, typeName: "screen", name: id, parentId: null, x: 0, y: 0, w: 10, h: 10 },
    ...more,
  }) as BoardItem;
const diff = (more: Partial<Diff<BoardItem>>): Diff<BoardItem> => ({
  ...{ added: new Map(), updated: new Map(), removed: new Map() },
  ...more,
});

test("a move leaves the pile as it was, and one that comes moves no other in it", () => {
  const ranks = new Ranks();
  const [a, b] = [screen("a"), screen("b")];
  const first = ranks.read([a, b]);
  const moved = { ...a, x: 90 };
  ranks.heard(diff({ updated: new Map([["a", { before: a, after: moved }]]) }));
  expect(ranks.read([moved, b]) === first).toBe(true);

  const between = screen("aa");
  ranks.heard(diff({ added: new Map([["aa", between]]) }));
  const then = ranks.read([moved, b, between]);
  expect([then.get("a"), then.get("b")]).toEqual([first.get("a"), first.get("b")]);
  expect([...then].sort(([, x], [, y]) => x - y).map(([id]) => id)).toEqual(["a", "aa", "b"]);

  const over = { ...moved, layer: 3 };
  ranks.heard(diff({ updated: new Map([["a", { before: moved, after: over }]]) }));
  const last = ranks.read([over, b, between]);
  expect([...last].sort(([, x], [, y]) => x - y).map(([id]) => id)).toEqual(["aa", "b", "a"]);
  expect([last.get("aa"), last.get("b")]).toEqual([then.get("aa"), then.get("b")]);
});
