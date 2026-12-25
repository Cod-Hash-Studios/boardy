import { describe, expect, it } from "bun:test";
import { allOrNone } from "../src/env-group";

interface Parsed {
  A?: string;
  B?: string;
  C?: string;
}

const none: Parsed = {};
const onlyA: Parsed = { A: "a" };
const onlyB: Parsed = { B: "b" };

describe("allOrNone", () => {
  it("reads a group set whole, with each value as set", () => {
    const parsed: Parsed = { A: "a", B: "b", C: "c" };
    const problems: string[] = [];
    if (!allOrNone(parsed, ["A", "B", "C"], problems)) throw new Error("not read as set");
    const set: string = parsed.A;
    expect(set).toBe("a");
    expect(problems).toEqual([]);
  });

  it("reads a group none of which is set as off, with no problem", () => {
    const problems: string[] = [];
    expect(allOrNone(none, ["A", "B", "C"], problems)).toBe(false);
    expect(problems).toEqual([]);
  });

  it("names the whole group when only some of it is set", () => {
    const problems: string[] = [];
    expect(allOrNone(onlyB, ["A", "B", "C"], problems)).toBe(false);
    expect(problems).toEqual(["A, B and C are set together, or none."]);
    allOrNone(onlyA, ["A", "B"], problems);
    expect(problems.at(-1)).toBe("A and B are set together, or none.");
  });
});
