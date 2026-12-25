import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { TitleCut } from "../../src/render/title-cut";

const width = (text: string) => [...text].length * 7;

describe("a title cut to its room", () => {
  test("never runs past the room, and is whole whenever it fits", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "grapheme", maxLength: 40 }),
        fc.array(fc.integer({ min: 0, max: 400 }), { minLength: 1, maxLength: 8 }),
        (name, rooms) => {
          const title = new TitleCut(name, width);
          for (const room of rooms) {
            const { text: cut } = title.fit(room);
            expect(width(cut)).toBeLessThanOrEqual(room);
            if (width(name) <= room) expect(cut).toBe(name);
          }
        },
      ),
    );
  });

  test("never splits an emoji, nor a letter from its vowel", () => {
    expect(new TitleCut("😀😀😀😀", width).fit(24).text).toBe("😀😀…");
    expect(new TitleCut("👩‍🚀👩‍🚀👩‍🚀", width).fit(32).text).toBe("👩‍🚀…");
    expect(new TitleCut("किकिकि", width).fit(24).text).toBe("कि…");
  });
});
