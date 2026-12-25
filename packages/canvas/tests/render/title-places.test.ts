import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { type Bounds, overlaps } from "../../src/geometry/bounds";
import { TitlePlaces } from "../../src/render/title-places";

const place: fc.Arbitrary<Bounds> = fc.record({
  x: fc.integer({ min: -300, max: 300 }),
  y: fc.integer({ min: -300, max: 300 }),
  w: fc.integer({ min: 1, max: 120 }),
  h: fc.integer({ min: 1, max: 40 }),
});

describe("the titles' places", () => {
  test("each is given unless one given before is in the way", () => {
    fc.assert(
      fc.property(fc.array(place, { maxLength: 60 }), (asked) => {
        const places = new TitlePlaces();
        const given: Bounds[] = [];
        for (const one of asked) {
          const free = !given.some((taken) => overlaps(taken, one));
          expect(places.inTheWay(one) === null).toBe(free);
          if (!free) continue;
          places.take({ ...one, id: `${given.length}` });
          given.push(one);
        }
      }),
    );
  });

  test("a press finds the one it is on", () => {
    const places = new TitlePlaces();
    places.take({ id: "under", x: 0, y: 20, w: 50, h: 24 });
    places.take({ id: "beside", x: 60, y: 20, w: 50, h: 24 });
    const at = (x: number, y: number) => places.at({ x, y });
    expect([at(10, 21), at(10, 43), at(70, 30), at(55, 30), at(10, 50)]).toEqual([
      ...["under", "under", "beside"],
      ...[null, null],
    ]);
  });
});
