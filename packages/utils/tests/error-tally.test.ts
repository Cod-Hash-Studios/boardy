import { describe, expect, it } from "bun:test";
import { errorTally, processErrors } from "../src/error-tally";
import { MINUTE } from "../src/time";

describe("errorTally", () => {
  const start = new Date("2026-11-20T10:00:30Z");
  const later = (ms: number) => new Date(start.getTime() + ms);

  it("counts nothing, and no last error, before any", () => {
    expect(errorTally().read(start)).toEqual({ last15min: 0, lastErrorAt: null });
  });

  it("counts each error noted in the last 15 minutes, and names the last", () => {
    const tally = errorTally();
    tally.note(start);
    tally.note(later(MINUTE));
    expect(tally.read(later(2 * MINUTE))).toEqual({
      last15min: 2,
      lastErrorAt: later(MINUTE).toISOString(),
    });
  });

  it("forgets an error past 15 minutes, keeping the last one's time", () => {
    const tally = errorTally();
    tally.note(start);
    expect(tally.read(later(16 * MINUTE))).toEqual({
      last15min: 0,
      lastErrorAt: start.toISOString(),
    });
  });

  it("holds a flood in a bounded memory: one count per minute", () => {
    const tally = errorTally();
    for (let minute = 0; minute < 120; minute++) {
      for (let i = 0; i < 50; i++) tally.note(later(minute * MINUTE));
    }
    expect(tally.buckets()).toBeLessThanOrEqual(15);
    expect(tally.read(later(119 * MINUTE)).last15min).toBe(15 * 50);
  });
});

describe("processErrors", () => {
  // Next.js bundles `instrumentation.ts`, which reports, apart from the route
  // that reads the count: each bundle holds a copy of this module.
  it("is one tally for every copy of the module a process loads", async () => {
    // Bun loads a path under another query as another copy, as a second bundle would.
    const copy = `${import.meta.dir}/../src/error-tally.ts?another-bundle`;
    const other = (await import(copy)) as typeof import("../src/error-tally");
    expect(other.errorTally).not.toBe(errorTally);
    const before = processErrors.read().last15min;
    other.processErrors.note();
    expect(processErrors.read().last15min).toBe(before + 1);
  });
});
