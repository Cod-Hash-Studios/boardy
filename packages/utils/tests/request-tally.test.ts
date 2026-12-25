import { describe, expect, it } from "bun:test";
import { requestTally } from "../src/request-tally";
import { MINUTE } from "../src/time";

describe("requestTally", () => {
  const at = new Date("2026-11-27T10:00:30Z");

  it("counts nothing, and no percentile, before any request", () => {
    expect(requestTally().read(at)).toEqual({ last15min: 0, status5xx: 0, p95Ms: null });
  });

  it("counts the requests and the 5xx of the window, and the bucket of their 95th percentile", () => {
    const tally = requestTally();
    for (let i = 0; i < 95; i++) tally.note(200, 8, at);
    for (let i = 0; i < 4; i++) tally.note(503, 300, at);
    tally.note(200, 12_000, at);
    expect(tally.read(at)).toEqual({ last15min: 100, status5xx: 4, p95Ms: 10 });
    // One more slow request moves the 95th percentile to its bucket.
    tally.note(200, 400, at);
    expect(tally.read(at).p95Ms).toBe(500);
  });

  it("reports the longest duration when the percentile falls past the last bound", () => {
    const tally = requestTally();
    tally.note(200, 42_000.4, at);
    expect(tally.read(at).p95Ms).toBe(42_000);
  });

  it("forgets a request past 15 minutes", () => {
    const tally = requestTally();
    tally.note(500, 50, at);
    expect(tally.read(new Date(at.getTime() + 15 * MINUTE))).toEqual({
      last15min: 0,
      status5xx: 0,
      p95Ms: null,
    });
  });
});
