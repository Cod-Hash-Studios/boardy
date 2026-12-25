import { describe, expect, it } from "bun:test";
import { classifyHistory, type JournalEntry } from "../../../src/db/migration-journal";

const journal: JournalEntry[] = [
  { tag: "0000_a", when: 100 },
  { tag: "0001_b", when: 200 },
  { tag: "0002_c", when: 300 },
];
const recorded = (...whens: number[]) => new Set(whens.map(String));

describe("classifyHistory", () => {
  it("reads the same migrations as current", () => {
    expect(classifyHistory(journal, recorded(100, 200, 300))).toEqual({
      state: "current",
      missing: [],
      unknown: [],
    });
  });

  it("reads an empty database, and one behind the journal, as older", () => {
    expect(classifyHistory(journal, recorded()).state).toBe("older");
    const behind = classifyHistory(journal, recorded(100, 200));
    expect(behind.state).toBe("older");
    expect(behind.missing.map((entry) => entry.tag)).toEqual(["0002_c"]);
  });

  it("reads migrations recorded after the journal's last one as newer", () => {
    // Release N booted on a database release N+1 migrated: a rollback.
    expect(classifyHistory(journal, recorded(100, 200, 300, 500, 400))).toEqual({
      state: "newer",
      missing: [],
      unknown: ["400", "500"],
    });
  });

  it("reads an unknown migration before a known one as foreign", () => {
    expect(classifyHistory(journal, recorded(50, 100, 200, 300)).state).toBe("foreign");
    expect(classifyHistory(journal, recorded(100, 150, 200, 300)).state).toBe("foreign");
  });

  it("reads a history that forked from the journal as foreign", () => {
    // 300 never applied, and 400 from a branch this build does not carry.
    expect(classifyHistory(journal, recorded(100, 200, 400)).state).toBe("foreign");
  });

  it("reads another project's history as foreign", () => {
    expect(classifyHistory(journal, recorded(7, 8, 9)).state).toBe("foreign");
    expect(classifyHistory([], recorded(7)).state).toBe("foreign");
  });
});
