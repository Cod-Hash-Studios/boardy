import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { orderBindings, type Restacking, restack } from "../../src/arrange/order";
import type { BoardItem } from "../../src/model/board-item";
import type { Editor } from "../../src/tools/editor";
import { place, realBoard, setUp, shape, snapshot } from "../tools/boards";

const pileOf = (editor: Editor): string[] =>
  [...editor.store.values()]
    .filter(({ typeName }) => typeName === "object")
    .sort((a, b) => editor.board.compare(a, b))
    .map(({ id }) => id);

/** `a` under `b` under `c`, all of one layer, all over each other. */
const three = () => [shape("a", place(0, 0)), shape("b", place(10, 10)), shape("c", place(20, 20))];

describe("the pile", () => {
  test("one goes to the front, to the back, or one step", () => {
    const { editor } = setUp(three());
    const after = (id: string, how: Restacking) => {
      editor.select([id]);
      restack(editor, how);
      return pileOf(editor).join("");
    };
    expect(after("a", "forward")).toBe("bac");
    expect(after("a", "forward")).toBe("bca");
    expect(after("a", "backward")).toBe("bac");
    expect(after("c", "back")).toBe("cba");
    expect(after("b", "front")).toBe("cab");
  });

  test("a step passes what it overlaps, over what lies elsewhere", () => {
    const { editor } = setUp([
      shape("a", place(0, 0)),
      shape("b", place(900, 900)),
      shape("c", place(20, 20)),
    ]);
    editor.select(["a"]);
    restack(editor, "forward");
    expect(pileOf(editor).join("")).toBe("bca");
  });

  test("nothing is written, and no step made, for one already there", () => {
    const { editor, store } = setUp(three());
    const before = snapshot(store);
    editor.select(["c"]);
    restack(editor, "front");
    restack(editor, "forward");
    expect(snapshot(store)).toEqual(before);
  });

  test("the others keep their order, and so do those selected, whatever is asked", () => {
    const item = fc.record({
      x: fc.integer({ min: 0, max: 200 }),
      w: fc.integer({ min: 20, max: 150 }),
      layer: fc.constantFrom(undefined, 0, 1, 1.5),
    });
    const how = fc.constantFrom<Restacking>("front", "back", "forward", "backward");
    const asked = fc.array(fc.tuple(how, fc.array(fc.nat(9), { minLength: 1, maxLength: 4 })), {
      maxLength: 6,
    });
    fc.assert(
      fc.property(fc.array(item, { minLength: 2, maxLength: 10 }), asked, (items, steps) => {
        const { editor } = setUp(
          items.map(({ x, w, layer }, n): BoardItem => {
            const made = shape(`s${n}`, place(x, 0, w, 50));
            return layer === undefined ? made : { ...made, layer };
          }),
        );
        for (const [way, picked] of steps) {
          const ids = new Set(picked.map((n) => `s${n % items.length}`));
          const before = pileOf(editor);
          editor.select(ids);
          restack(editor, way);
          const after = pileOf(editor);
          const only = (pile: string[], chosen: boolean) =>
            pile.filter((id) => ids.has(id) === chosen);
          expect(only(after, false)).toEqual(only(before, false));
          expect(only(after, true)).toEqual(only(before, true));
          if (way === "front") expect(after.slice(-ids.size)).toEqual(only(before, true));
          if (way === "back") expect(after.slice(0, ids.size)).toEqual(only(before, true));
        }
      }),
    );
  });

  test("goes by the brackets, and one undo takes it back", () => {
    const { editor, hand } = setUp(three(), { bindings: orderBindings });
    editor.select(["a"]);
    hand.key("]");
    expect(pileOf(editor).join("")).toBe("bca");
    editor.undo();
    expect(pileOf(editor).join("")).toBe("abc");
    hand.key("]", { command: true, alt: true, shift: true });
    expect(pileOf(editor).join("")).toBe("bac");
  });

  test("with ⌘ they go by their place, whatever is printed there", () => {
    const { editor, hand } = setUp(three(), { bindings: orderBindings });
    editor.select(["a"]);
    hand.key("$", { command: true, code: "BracketRight" });
    expect(pileOf(editor).join("")).toBe("bac");
    hand.key("‘", { command: true, alt: true, code: "BracketRight" });
    expect(pileOf(editor).join("")).toBe("bca");
    hand.key("“", { command: true, alt: true, code: "BracketLeft" });
    expect(pileOf(editor).join("")).toBe("abc");
    // Typed with Alt elsewhere on the keyboard, it is one step still.
    hand.key("]", { command: true, alt: true, code: "Minus" });
    expect(pileOf(editor).join("")).toBe("bac");
  });

  test("on a real board, the front writes the one selected", () => {
    const { editor, store } = setUp(realBoard());
    const before = snapshot(store);
    editor.select(["o1"]);
    restack(editor, "front");
    expect(pileOf(editor).at(-1)).toBe("o1");
    const changed = [...store.values()].filter((item) => item !== before[item.id]);
    expect(changed.map(({ id }) => id)).toEqual(["o1"]);
  });
});
