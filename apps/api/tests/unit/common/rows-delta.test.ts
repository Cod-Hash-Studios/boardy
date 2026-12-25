import { describe, expect, it } from "bun:test";
import { type RowsDelta, rowsDiff, rowsPatch } from "@app/types";
import fc from "fast-check";

const rebuilt = (base: unknown, next: unknown) => {
  const delta = rowsDiff(base, next);
  return JSON.stringify(
    delta ? rowsPatch(base, JSON.parse(JSON.stringify(delta)) as RowsDelta) : base,
  );
};

describe("what changed between two answers", () => {
  it("says nothing where two answers say the same, members and rows in the same order", () => {
    const answer = {
      name: "a",
      page: {
        rows: [
          { id: "1", x: 1 },
          { id: "2", x: 2 },
        ],
        far: null,
      },
    };
    expect(rowsDiff(answer, JSON.parse(JSON.stringify(answer)))).toBeNull();
  });

  it("sends the rows changed whole, names the rows gone and where each new one stands", () => {
    const base = {
      revision: 1,
      nodes: [
        { id: "a", x: 0 },
        { id: "b", x: 0 },
        { id: "c", x: 0 },
      ],
      tags: ["x"],
    };
    const next = {
      revision: 2,
      nodes: [
        { id: "a", x: 5 },
        { id: "c", x: 0 },
        { id: "d", x: 9 },
      ],
      tags: ["x"],
    };
    expect(rowsDiff(base, next)).toEqual({
      at: {
        revision: { put: 2 },
        nodes: {
          rows: [
            { id: "a", x: 5 },
            { id: "d", x: 9 },
          ],
          drop: ["b"],
          add: [["d", "c"]],
        },
      },
    });
    expect(rebuilt(base, next)).toBe(JSON.stringify(next));
  });

  it("names every row in order where the rows held changed places, and every member where the members did", () => {
    const base = { a: 1, rows: [{ id: "a" }, { id: "b" }, { id: "c" }] };
    const next = { rows: [{ id: "c" }, { id: "a" }, { id: "b" }], z: null, a: 1 };
    expect(rowsDiff(base, next)).toEqual({
      at: { rows: { rows: [], ids: ["c", "a", "b"] }, z: { put: null } },
      keys: ["rows", "z", "a"],
    });
    expect(rebuilt(base, next)).toBe(JSON.stringify(next));
  });

  it("places anew the rows that changed and moved with it, in a list kept in the order of what they say", () => {
    // Screens in reading order: one moved down the page changes its place in the list too.
    const base = [
      { id: "a", y: 0 },
      { id: "b", y: 1 },
      { id: "c", y: 2 },
      { id: "d", y: 3 },
    ];
    const next = [
      { id: "b", y: 1 },
      { id: "c", y: 2 },
      { id: "a", y: 2.5 },
      { id: "d", y: 3 },
      { id: "e", y: 9 },
    ];
    expect(rowsDiff(base, next)).toEqual({
      rows: [
        { id: "a", y: 2.5 },
        { id: "e", y: 9 },
      ],
      add: [
        ["a", "c"],
        ["e", "d"],
      ],
    });
    expect(rebuilt(base, next)).toBe(JSON.stringify(next));
  });

  it("replaces whole what is no list of rows: a list of words, rows with an id twice, a value of another kind", () => {
    expect(rowsDiff(["a"], ["a", "b"])).toEqual({ put: ["a", "b"] });
    expect(rowsDiff([{ id: "a" }, { id: "a" }], [{ id: "a" }])).toEqual({ put: [{ id: "a" }] });
    expect(rowsDiff({ far: null }, { far: { tiles: "t" } })).toEqual({
      at: { far: { put: { tiles: "t" } } },
    });
    expect(rowsDiff([], [{ id: "a" }])).toEqual({ rows: [{ id: "a" }], add: [["a", null]] });
  });

  it("refuses a delta that does not fit what is held", () => {
    expect(() => rowsPatch({ a: 1 }, { rows: [] })).toThrow();
    expect(() => rowsPatch([{ id: "a" }], { rows: [], ids: ["a", "b"] })).toThrow();
    expect(() => rowsPatch({ a: 1 }, { at: {}, keys: ["a", "b"] })).toThrow();
    expect(() => rowsPatch(3, { at: {} })).toThrow();
  });

  // Answers as the API gives them: members of every kind, lists of rows by id, lists of words.
  const leaf = fc.oneof(
    fc.integer(),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.string(),
    fc.boolean(),
    fc.constant(null),
    fc.array(fc.string(), { maxLength: 3 }),
  );
  const key = fc.constantFrom("a", "b", "c", "d", "e", "rows", "page", "far");
  const id = fc.constantFrom("1", "2", "3", "4", "5", "6", "7", "8");
  const value: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
    row: fc.record(
      { id, x: fc.integer({ min: 0, max: 3 }), more: fc.option(tie("object"), { nil: undefined }) },
      { requiredKeys: ["id", "x"] },
    ),
    rows: fc.uniqueArray(tie("row") as fc.Arbitrary<{ id: string }>, {
      selector: (row) => row.id,
      maxLength: 8,
    }),
    dupes: fc.array(tie("row"), { maxLength: 4 }),
    object: fc.dictionary(
      key,
      fc.oneof({ depthSize: "small" }, leaf, tie("rows"), tie("dupes"), tie("object")),
      { maxKeys: 5 },
    ),
    value: fc.oneof(leaf, tie("rows"), tie("object")),
  })).value;

  it("rebuilds any answer from any other and what changed between them, as the server serialised it", () => {
    fc.assert(
      fc.property(value, value, (base, next) => {
        const [a, b] = [
          JSON.parse(JSON.stringify(base ?? null)),
          JSON.parse(JSON.stringify(next ?? null)),
        ];
        expect(rebuilt(a, b)).toBe(JSON.stringify(b));
        expect(rowsDiff(a, JSON.parse(JSON.stringify(a)))).toBeNull();
      }),
      { numRuns: 3000 },
    );
  });

  it("rebuilds an answer from one a few rows away: moved, dropped, added, shuffled", () => {
    const rows = fc.uniqueArray(fc.record({ id, x: fc.integer({ min: 0, max: 3 }) }), {
      selector: (row) => row.id,
      maxLength: 8,
    });
    fc.assert(
      fc.property(rows, rows, fc.boolean(), (held, other, shuffle) => {
        // What stays keeps its place, or not; what is new lands among it.
        const kept = held.filter((row) => row.x !== 0);
        const next = shuffle
          ? [...other.filter((row) => !kept.some((k) => k.id === row.id)), ...kept.reverse()]
          : [...kept, ...other.filter((row) => !held.some((h) => h.id === row.id))];
        const [a, b] = [
          { page: { nodes: held, revision: 1 } },
          { page: { nodes: next, revision: 2 } },
        ];
        expect(rebuilt(a, b)).toBe(JSON.stringify(b));
      }),
      { numRuns: 2000 },
    );
  });
});
