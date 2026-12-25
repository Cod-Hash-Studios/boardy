import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { group, holdingKeys, ungroup, unlockAll } from "../../src/frames/commands";
import type { BoardItem } from "../../src/model/board-item";
import { place, screen, section, setUp, shape, snapshot } from "../tools/boards";

const abc = ["a", "b", "c", "d"].map((id, n) => shape(id, place(n * 200, 0)));
const framed = (items: readonly BoardItem[]) => setUp(items, { bindings: holdingKeys });

describe("groups", () => {
  test("⌘G groups, again puts it in another, ⇧⌘G undoes the outer one alone", () => {
    const { store, editor, hand, selected } = framed(abc);
    const groups = () => ["a", "b", "c"].map((id) => store.get(id)?.group);
    editor.select(["a", "b"]);
    hand.key("g", { command: true });
    hand.click(50, 50);
    expect(selected()).toEqual(["a", "b"]);
    editor.select(["a", "b", "c"]);
    hand.key("g", { command: true });
    expect(groups()).toEqual([["new-1", "new-2"], ["new-1", "new-2"], ["new-2"]]);
    hand.key("g", { command: true, shift: true });
    expect(groups()).toEqual([["new-1"], ["new-1"], undefined]);
    expect("group" in (store.get("c") ?? {})).toBe(false);
    editor.undo();
    editor.undo();
    editor.undo();
    expect(snapshot(store)).toEqual(Object.fromEntries(abc.map((item) => [item.id, item])));
  });

  test("two of a group entered make one inside it", () => {
    const { store, editor } = framed(abc.map((item) => ({ ...item, group: ["g"] })));
    editor.select(["a", "b"], "g");
    group(editor);
    expect(store.get("a")?.group).toEqual(["new-1", "g"]);
    expect(editor.selection.entered).toBe("g");
    ungroup(editor);
    expect(store.get("a")?.group).toEqual(["g"]);
  });

  test("things of two sections grouped are held by the nearest that holds both", () => {
    const { store, editor } = framed([
      section("zone", place(0, 0, 900, 900)),
      section("one", place(0, 0, 400, 400), { parentId: "zone" }),
      section("two", place(500, 0, 400, 400), { parentId: "zone" }),
      screen("a", place(0, 0), { parentId: "one" }),
      screen("b", place(500, 0), { parentId: "two" }),
    ]);
    editor.select(["a", "b"]);
    group(editor);
    expect([store.get("a")?.parentId, store.get("b")?.parentId]).toEqual(["zone", "zone"]);
  });

  test("⌘G reads each thing selected a few times, however many there are", () => {
    const many = Array.from({ length: 300 }, (_, n) =>
      shape(`o${n}`, place(n * 120, 0), { parentId: "zone", group: ["g"] }),
    );
    const { editor } = framed([section("zone", place(-10, -10, 40_000, 200)), ...many]);
    const { board } = editor;
    const [groupOf, holdersOf] = [board.groupOf.bind(board), board.holdersOf.bind(board)];
    let read = 0;
    board.groupOf = (one) => {
      const found = groupOf(one);
      read += found.size;
      return found;
    };
    board.holdersOf = (item) => {
      read++;
      return holdersOf(item);
    };
    editor.select(many.map(({ id }) => id));
    read = 0;
    group(editor);
    expect(read).toBeLessThan(6 * many.length);
    expect(board.get("o0")?.group).toEqual(["g", "new-1"]);
  });

  test("whatever is grouped and ungrouped, two groups never cross", () => {
    const step = fc.tuple(
      fc.uniqueArray(fc.constantFrom("a", "b", "c", "d"), { minLength: 1 }),
      fc.boolean(),
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 12 }), (steps) => {
        const { store, editor } = framed(abc);
        for (const [ids, makes] of steps) {
          editor.select(ids);
          if (makes) group(editor);
          else ungroup(editor);
          const sets = new Map<string, Set<string>>();
          for (const item of store.values()) {
            for (const one of item.group ?? []) {
              sets.set(one, (sets.get(one) ?? new Set()).add(item.id));
            }
          }
          for (const item of store.values()) {
            const [...path] = (item.group ?? []).map((one) => sets.get(one) ?? new Set<string>());
            for (const [n, inner] of path.entries()) {
              for (const id of inner) expect(path[n + 1]?.has(id) ?? true).toBe(true);
            }
          }
        }
      }),
    );
  });
});

test("⇧⌘L locks what is selected, out of a press's reach, and frees it again", () => {
  const { store, editor, hand, selected } = framed(abc);
  editor.select(["a", "b"]);
  hand.key("l", { command: true, shift: true });
  expect(selected()).toEqual(["a", "b"]);
  hand.drag([50, 50], [50, 300]);
  expect(store.get("a")).toMatchObject({ y: 0, locked: true });
  expect(selected()).toEqual([]);
  unlockAll(editor);
  expect(store.get("a")).toEqual(abc[0] as BoardItem);
  editor.undo();
  editor.select(["a", "b"]);
  hand.key("l", { command: true, shift: true });
  expect(store.get("b")).toEqual(abc[1] as BoardItem);
});
