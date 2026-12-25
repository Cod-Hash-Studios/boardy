import { expect, test } from "bun:test";
import fc from "fast-check";
import { place, setUp, shape } from "./boards";

const box = fc.record({
  x: fc.integer({ min: 0, max: 900 }),
  y: fc.integer({ min: 0, max: 900 }),
  w: fc.integer({ min: 0, max: 300 }),
  h: fc.integer({ min: 0, max: 300 }),
});
const step = fc.record({
  moved: fc.array(fc.tuple(fc.nat({ max: 29 }), box), { maxLength: 8 }),
  asked: box,
  held: fc.uniqueArray(fc.nat({ max: 29 })),
});

test("near a box is all that meets it where it now is, but for what is left out, whoever asked before", () => {
  fc.assert(
    fc.property(fc.array(box, { minLength: 30, maxLength: 30 }), fc.array(step), (all, steps) => {
      const now = new Map(all.map((at, nth) => [`s${nth}`, at]));
      const { editor, store } = setUp([...now].map(([id, at]) => shape(id, at)));
      for (const { moved, asked, held } of steps) {
        const next = moved.map(([nth, at]) => shape(`s${nth}`, at));
        store.transact(() => store.put(next));
        for (const { id, x, y, w, h } of next) now.set(id, place(x, y, w, h));
        const but = new Set(held.map((nth) => `s${nth}`));
        // Half the width of its outline is drawn about each.
        const ink = 0.5;
        const meets = [...now].filter(
          ([id, { x, y, w, h }]) =>
            !but.has(id) &&
            x - ink <= asked.x + asked.w &&
            asked.x <= x + w + ink &&
            y - ink <= asked.y + asked.h &&
            asked.y <= y + h + ink,
        );
        const found = editor.board.near(asked, but).map(({ id }) => id);
        expect(found.sort()).toEqual(meets.map(([id]) => id).sort());
      }
    }),
  );
});
