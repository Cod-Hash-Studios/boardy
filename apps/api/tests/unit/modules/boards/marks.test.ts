import { describe, expect, it } from "bun:test";
import { boardObjectSchema } from "@app/types/modules/boards/dto";
import { marksAfter } from "@app/types/modules/boards/marks";
import fc from "fast-check";

const bold = (from: number, to: number) => ({ from, to, bold: true as const });

describe("the marks of a text changed by who knows none", () => {
  it.each([
    ["a word put before", "le prix", "tout le prix", [bold(3, 7)], [bold(8, 12)]],
    ["a word put after", "le prix", "le prix juste", [bold(3, 7)], [bold(3, 7)]],
    ["the marked word replaced", "le prix", "le coût", [bold(3, 7)], [bold(3, 7)]],
    ["letters added inside", "le prix", "le priiix", [bold(3, 7)], [bold(3, 9)]],
    ["the marked word deleted", "le prix fixe", "le fixe", [bold(3, 8)], []],
    ["everything replaced", "abc", "xyz", [bold(1, 2)], []],
    ["everything deleted", "abc", "", [bold(0, 3)], []],
    ["an emoji for another", "a 😀 b", "a 😃 b", [bold(2, 4)], [bold(2, 4)]],
  ])("%s", (_, before, after, marks, kept) => {
    expect(marksAfter(before, after, marks)).toEqual(kept);
  });

  it("always answers marks the schema takes", () => {
    const words = fc.string({ unit: fc.constantFrom("a", "b", "😀", "😃", " "), maxLength: 12 });
    fc.assert(
      fc.property(words, words, fc.array(fc.nat(12), { maxLength: 8 }), (before, after, cuts) => {
        const at = [...new Set(cuts.filter((cut) => cut <= before.length))].sort((a, b) => a - b);
        const marks = at.slice(1).map((to, index) => bold(at[index] as number, to));
        const kept = marksAfter(before, after, marks);
        expect(
          boardObjectSchema.safeParse({ kind: "note", text: after, marks: kept }).success,
        ).toBe(true);
      }),
    );
  });
});
