import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { overlaps } from "../../src/geometry/bounds";
import { SheetPacker, type Slot } from "../../src/render/sheet-packer";

const SIDE = 512;
const side = fc.integer({ min: 1, max: 160 });
/** A take of a size, or giving back the slot at an index of those held. */
const step = fc.oneof(
  { weight: 3, arbitrary: fc.record({ w: side, h: side }) },
  { weight: 2, arbitrary: fc.record({ give: fc.nat() }) },
);

describe("a sheet's places", () => {
  test("never overlap nor leave the sheet, and all given back leave it whole", () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 200 }), (steps) => {
        const packer = new SheetPacker(SIDE);
        const held: Slot[] = [];
        for (const one of steps) {
          if ("give" in one) {
            const [slot] = held.length ? held.splice(one.give % held.length, 1) : [];
            if (slot) packer.give(slot);
            continue;
          }
          const slot = packer.take(one.w, one.h);
          if (!slot) continue;
          expect(slot).toMatchObject(one);
          expect(slot.x + slot.w).toBeLessThanOrEqual(SIDE);
          expect(slot.y + slot.h).toBeLessThanOrEqual(SIDE);
          for (const other of held) expect(overlaps(slot, other)).toBe(false);
          held.push(slot);
        }
        expect(packer.used).toBe(held.reduce((sum, slot) => sum + slot.w * slot.h, 0));
        for (const slot of held) packer.give(slot);
        expect(packer.take(SIDE, SIDE)).toEqual({ x: 0, y: 0, w: SIDE, h: SIDE });
      }),
    );
  });

  test("hold sixteen whole tiles, the size the images are cut at", () => {
    const packer = new SheetPacker(2048);
    const slots = Array.from({ length: 16 }, () => packer.take(512, 512));
    expect(slots).not.toContain(null);
    expect(packer.take(1, 1)).toBeNull();
  });
});
