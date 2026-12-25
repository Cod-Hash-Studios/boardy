import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { type Bounds, middleOf, type Point } from "../../src/geometry/bounds";
import { turned } from "../../src/geometry/geometry";
import { angleOf, type BoardItem } from "../../src/model/board-item";
import { gripAt, type ResizeGrip, resized } from "../../src/tools/grips";
import { outlineOf, radians } from "../../src/tools/outline";
import { stretched, turnedBy } from "../../src/tools/transform";
import { arrow, shape } from "./boards";

const whole = (min: number, max: number) => fc.integer({ min, max });
const box: fc.Arbitrary<Bounds> = fc.record({
  x: whole(-500, 500),
  y: whole(-500, 500),
  w: whole(30, 400),
  h: whole(30, 400),
});
const way: fc.Arbitrary<Point> = fc.record({ x: whole(-600, 600), y: whole(-600, 600) });
const angle = whole(-179, 180);
const side = fc.constantFrom(-1 as const, 0 as const, 1 as const);
const grip: fc.Arbitrary<ResizeGrip> = fc
  .record({ x: side, y: side })
  .filter(({ x, y }) => x !== 0 || y !== 0);
const FREE = {
  keep: false,
  centre: false,
  whole: false,
  min: 0,
  max: Number.POSITIVE_INFINITY,
  flips: false,
};

/** A point of a box, -1 its left or top and 1 the other, on the board. */
function on(at: Bounds, by: number, x: number, y: number): Point {
  const middle = middleOf(at);
  const point = { x: middle.x + (x * at.w) / 2, y: middle.y + (y * at.h) / 2 };
  return turned([point], by, middle)[0] ?? point;
}

function near(a: Point, b: Point): void {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
}

describe("a box resized", () => {
  test("keeps the side opposite the hand where it is, whatever its angle", () => {
    fc.assert(
      fc.property(
        box,
        angle,
        grip,
        way,
        fc.boolean(),
        fc.boolean(),
        (at, by, held, gone, keep, flips) => {
          const rule = { ...FREE, keep, flips };
          const { box: next, flipX, flipY } = resized(at, radians(by), held, gone, rule);
          const x = held.x * (flipX ? -1 : 1);
          const y = held.y * (flipY ? -1 : 1);
          near(on(next, radians(by), -x, -y), on(at, radians(by), -held.x, -held.y));
          expect(Math.min(next.w, next.h)).toBeGreaterThanOrEqual(0);
        },
      ),
    );
  });

  test("puts a corner free of any rule under the hand", () => {
    fc.assert(
      fc.property(box, angle, way, (at, by, gone) => {
        const {
          box: next,
          flipX,
          flipY,
        } = resized(at, radians(by), { x: 1, y: 1 }, gone, {
          ...FREE,
          flips: true,
        });
        fc.pre(next.w > 1 && next.h > 1);
        const was = on(at, radians(by), 1, 1);
        const corner = on(next, radians(by), flipX ? -1 : 1, flipY ? -1 : 1);
        near(corner, { x: was.x + gone.x, y: was.y + gone.y });
      }),
    );
  });

  test("from its middle leaves the middle, and in proportion leaves the proportion", () => {
    fc.assert(
      fc.property(box, angle, grip, way, (at, by, held, gone) => {
        const rule = { ...FREE, keep: true, centre: true, min: 0.1 };
        const { box: next } = resized(at, radians(by), held, gone, rule);
        near(middleOf(next), middleOf(at));
        expect(next.w / next.h).toBeCloseTo(at.w / at.h, 6);
      }),
    );
  });
});

describe("an item", () => {
  const item: fc.Arbitrary<BoardItem> = fc.oneof(
    fc
      .tuple(box, angle, fc.constantFrom("rectangle" as const, "diamond" as const))
      .map(([at, by, kind]) => shape("a", at, { shape: kind, ...(by === 0 ? {} : { angle: by }) })),
    fc.tuple(way, way).map(([from, to]) => arrow("a", from, to)),
  );

  test("turned is where each of its points turned is", () => {
    fc.assert(
      fc.property(item, angle, way, (one, by, about) => {
        const points = (of: BoardItem) => [...outlineOf(of).sides()].map(([from]) => from);
        const next = points(turnedBy(one, by, about));
        const wanted = turned(points(one), radians(by), about);
        for (const [at, point] of next.entries()) near(point, wanted[at] as Point);
      }),
    );
  });

  test("turned all the way round is as it was, its angle absent and not zero", () => {
    const start = shape("a", { x: 0, y: 0, w: 50, h: 20 });
    let one: BoardItem = start;
    for (let n = 0; n < 24; n++) one = turnedBy(one, 15, middleOf(start));
    expect(angleOf(one)).toBe(0);
    expect("angle" in one).toBe(false);
  });

  test("stretched with its selection's box keeps its place in it, mirrored when it flips", () => {
    fc.assert(
      fc.property(way, way, box, fc.boolean(), fc.boolean(), (from, to, next, flipX, flipY) => {
        fc.pre(to.x !== 0 && to.y !== 0);
        const line = arrow("a", from, to);
        const was = outlineOf(line).bounds;
        const made = stretched(line, was, { box: next, flipX, flipY });
        const { bounds } = outlineOf(made);
        near(bounds, next);
        near({ x: bounds.w, y: bounds.h }, { x: next.w, y: next.h });
        const right = (one: BoardItem) =>
          "points" in one ? Math.sign(one.points.at(-1)?.x ?? 0) : 0;
        expect(right(made)).toBe(right(line) * (flipX ? -1 : 1));
      }),
    );
  });
});

describe("a grip", () => {
  test("is found on each corner and side of a box, whatever its angle and the zoom", () => {
    fc.assert(
      fc.property(box, angle, grip, fc.constantFrom(1, 2, 4), (at, by, held, zoom) => {
        const selection = { box: at, angle: radians(by), resizes: true };
        const point = on(at, radians(by), held.x, held.y);
        const grips = gripAt(selection, true, point, zoom);
        expect(grips).toEqual({ resize: held });
        expect(gripAt(selection, true, middleOf(at), zoom)).toBeNull();
        expect(gripAt({ ...selection, resizes: false }, false, point, zoom)).toBeNull();
      }),
    );
  });

  test("turns from outside a corner alone, and only what can be turned", () => {
    const selection = { box: { x: 0, y: 0, w: 100, h: 100 }, angle: 0, resizes: true };
    expect(gripAt(selection, true, { x: 112, y: 112 }, 1)).toEqual({ rotate: { x: 1, y: 1 } });
    expect(gripAt(selection, false, { x: 112, y: 112 }, 1)).toBeNull();
    expect(gripAt(selection, true, { x: 88, y: 88 }, 1)).toBeNull();
  });
});
