import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import {
  deleteOutside,
  type OutsideDeletionRule,
  warnKeptOutside,
} from "../../../src/common/outside-deletion";

describe("deleteOutside()", () => {
  const lines: { level: string; line: string }[] = [];
  const spies: { mockRestore: () => void }[] = [];
  beforeEach(() => {
    lines.length = 0;
    for (const level of ["warn", "error"] as const)
      spies.push(
        spyOn(console, level).mockImplementation((line: unknown) => {
          lines.push({ level, line: String(line) });
        }),
      );
  });
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  const ATTEMPTS: OutsideDeletionRule = { what: "a probe's copy", maxAttempts: 2 };
  const WINDOW: OutsideDeletionRule = { what: "a probe's copy" };

  /** Answers `answers` in turn, and records the row. */
  function holder(...answers: ("confirmed" | "refused")[]) {
    const row = { confirmed: 0, attempts: 0 };
    return {
      row,
      steps: {
        remove: async () => {
          const answer = answers.shift();
          return answer === "confirmed" ? ("confirmed" as const) : { failure: "refused" };
        },
        confirmed: async () => {
          row.confirmed++;
        },
        failed: async () => ++row.attempts,
      },
    };
  }

  it("records the deletion once the holder confirms it", async () => {
    const { row, steps } = holder("confirmed");
    expect(await deleteOutside(ATTEMPTS, steps, "k")).toEqual({ status: "deleted" });
    expect(row).toEqual({ confirmed: 1, attempts: 0 });
    expect(lines).toEqual([]);
  });

  it("counts each failure, logging none, then gives the copy up, logged as an error", async () => {
    const { row, steps } = holder("refused", "refused");
    expect(await deleteOutside(ATTEMPTS, steps, "k")).toEqual({
      status: "kept",
      failure: "refused",
    });
    expect(lines).toEqual([]);
    expect(await deleteOutside(ATTEMPTS, steps, "k")).toEqual({
      status: "given-up",
      failure: "refused",
    });
    expect(row).toEqual({ confirmed: 0, attempts: 2 });
    expect(lines.map(({ level }) => level)).toEqual(["error"]);
    expect(lines[0]?.line).toContain("an outside deletion was never confirmed, and is left");
    expect(lines[0]?.line).toContain(`"what":"a probe's copy"`);
  });

  it("warns of a run's kept copies once, with their count and the last failure", () => {
    warnKeptOutside(ATTEMPTS, { count: 0, failure: null });
    expect(lines).toEqual([]);
    warnKeptOutside(ATTEMPTS, { count: 3, failure: "unavailable" });
    expect(lines.map(({ level }) => level)).toEqual(["warn"]);
    expect(lines[0]?.line).toContain('"count":3');
    expect(lines[0]?.line).toContain('"failure":"unavailable"');
  });

  it("keeps asking a copy its statements bound, and refuses attempts it cannot count", async () => {
    const { row, steps } = holder("refused");
    expect((await deleteOutside(WINDOW, { ...steps, failed: undefined }, "k")).status).toBe("kept");
    expect(row.attempts).toBe(0);
    await expect(
      deleteOutside(ATTEMPTS, { ...holder("refused").steps, failed: undefined }, "k"),
    ).rejects.toThrow(/counts each failure/);
  });
});
