import { expect, test } from "bun:test";
import fc from "fast-check";
import { Container } from "pixi.js";
import { Pile } from "../../src/render/pile";

/** What is drawn, first to last: each part whole, in the order PixiJS sorts it by. */
const drawn = (pile: Pile): number[] =>
  pile.view.children.flatMap((part) => {
    part.sortChildren();
    return part.children.map(({ zIndex }) => zIndex);
  });

const step = fc.record({
  at: fc.nat({ max: 699 }),
  order: fc.integer({ min: -500, max: 500 }).map((order) => order / 2),
  leaves: fc.boolean(),
});

test("things laid, moved and taken off in any order are drawn as one list sorted by order", () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: -500, max: 500 }), { minLength: 700, maxLength: 700 }),
      fc.array(step, { maxLength: 60 }),
      (orders, steps) => {
        const pile = new Pile();
        const views = orders.map(() => new Container());
        const laid = new Map<Container, number>();
        const lay = (view: Container | undefined, order: number) => {
          if (!view) return;
          pile.lay(view, order);
          laid.set(view, order);
        };
        for (const [at, order] of orders.entries()) lay(views[at], order);
        for (const { at, order, leaves } of steps) {
          const view = views[at];
          if (!leaves) lay(view, order);
          else if (view && laid.delete(view)) view.removeFromParent();
        }
        expect(drawn(pile)).toEqual([...laid.values()].sort((a, b) => a - b));
        // More than one list is made, or a thing that comes has them all made again.
        expect(pile.view.children.length).toBeGreaterThan(2);
        pile.destroy();
      },
    ),
    { numRuns: 20 },
  );
});

test("more things at one order than a part takes stay in one", () => {
  const pile = new Pile();
  for (let made = 0; made < 600; made++) pile.lay(new Container(), 7);
  expect(drawn(pile)).toHaveLength(600);
  expect(pile.view.children).toHaveLength(1);
});
