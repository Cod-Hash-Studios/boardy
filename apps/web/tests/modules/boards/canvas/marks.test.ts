import { expect, test } from "bun:test";
import type { Mark } from "@app/canvas/model/board-item";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import fc from "fast-check";
import {
  isMarked,
  linkOf,
  lookTyped,
  type MarkLook,
  marksTyped,
  marksWith,
  partsOf,
} from "../../../../src/modules/boards/canvas/marks";

const bold = true as const;

/** A text as letters, each with the look it is written in: the plain way of doing it all. */
type Letters = readonly { readonly letter: string; readonly look: MarkLook }[];
const look = fc.constantFrom<MarkLook>(
  {},
  {},
  { bold: true },
  { bold: true, italic: true },
  { code: true },
  { link: "https://example.com" },
);
const letters = fc.array(fc.record({ letter: fc.constantFrom("a", "b", " "), look }), {
  maxLength: 12,
});
const textOf = (all: Letters) => all.map(({ letter }) => letter).join("");
const marksOf = (all: Letters): Mark[] =>
  all.reduce<Mark[]>((marks, one, at) => marksWith(textOf(all), marks, [at, at + 1], one.look), []);
const lettersOf = (text: string, marks: readonly Mark[]): Letters =>
  partsOf(text, marks).flatMap((part) =>
    [...part.text].map((letter) => ({ letter, look: part.look })),
  );
const range = fc.tuple(fc.nat(12), fc.nat(12)).map(([a, b]) => [Math.min(a, b), Math.max(a, b)]);

test("what is typed takes its look, and every other letter keeps its own", () => {
  fc.assert(
    fc.property(letters, range, letters, look, (all, places, typed, typedLook) => {
      const [from = 0, to = 0] = places.map((at) => Math.min(at, all.length));
      const put = typed.map(({ letter }) => ({ letter, look: typedLook }));
      const after = [...all.slice(0, from), ...put, ...all.slice(to)];
      const marks = marksTyped(textOf(all), marksOf(all), {
        ...{ from, to, length: typed.length, look: typedLook },
      });
      expect(lettersOf(textOf(after), marks)).toEqual(after);
      // As the format has them: in order, none over another, two alike never side by side.
      expect(marks).toEqual(marksOf(after));
    }),
  );
});

test("a text with all the parts it may have takes what is typed, and has none more", () => {
  const { marks: most } = BOARD_LIMITS;
  const text = "bb ".repeat(most);
  const full = Array.from({ length: most }, (_, at) => ({ from: 3 * at, to: 3 * at + 2, bold }));
  const at = fc.nat(text.length);
  fc.assert(
    fc.property(at, fc.nat(4), fc.nat(3), look, (from, over, length, typedLook) => {
      const to = Math.min(text.length, from + over);
      const marks = marksTyped(text, full, { from, to, length, look: typedLook });
      expect(marks.length).toBeLessThanOrEqual(most);
      expect(marks.every((mark) => mark.from < mark.to)).toBe(true);
      expect(marks.at(-1)?.to).toBeLessThanOrEqual(text.length - (to - from) + length);
    }),
  );
  // Plain in the middle of what is bold, it would cut it in two: it is bold too.
  expect(marksTyped(text, full, { from: 4, to: 4, length: 1, look: {} })[1]).toEqual({
    ...{ from: 3, to: 6, bold },
  });
});

test("a part is written another way, and back, whatever it was", () => {
  fc.assert(
    fc.property(letters, range, (all, places) => {
      const [from = 0, to = 0] = places.map((at) => Math.min(at, all.length));
      const text = textOf(all);
      const bold = marksWith(text, marksOf(all), [from, to], { bold: true });
      expect(isMarked(text, bold, [from, to], "bold")).toBe(from < to);
      const plain = marksWith(text, bold, [from, to], { bold: null });
      const expected = all.map(({ letter, look: { bold: was, ...others } }, at) => ({
        letter,
        look: at >= from && at < to ? others : { ...(was ? { bold: was } : {}), ...others },
      }));
      expect(lettersOf(text, plain)).toEqual(expected);
    }),
  );
});

test("what follows a bold word is bold, and what follows a link is not one", () => {
  const link = "https://example.com";
  const marks: Mark[] = [
    { from: 0, to: 2, bold: true },
    { from: 2, to: 4, link },
  ];
  expect([0, 1, 2, 3, 4, 5].map((at) => lookTyped(marks, at))).toEqual([
    {},
    { bold: true },
    { bold: true },
    { link },
    {},
    {},
  ]);
});

test("an address is typed as people write it, and only a page or a mailbox is a link", () => {
  const typed = {
    "example.com": "https://example.com/",
    " http://example.com/a?b=c ": "https://example.com/a?b=c",
    "example.com:8080/x": "https://example.com:8080/x",
    "hello@example.com": "mailto:hello@example.com",
    "mailto:hello@example.com": "mailto:hello@example.com",
    "javascript:alert(1)": null,
    "data:text/html,x": null,
    "file:///etc/hosts": null,
    [`example.com/${"a".repeat(2000)}`]: null,
    codhash: null,
    "two words": null,
    "": null,
  };
  expect(Object.keys(typed).map(linkOf)).toEqual(Object.values(typed));
});
