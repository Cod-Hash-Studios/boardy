import { describe, expect, test } from "bun:test";
import { before, DAY, HOUR, MINUTE, SECOND, secondsOf } from "../src/time";

describe("time units", () => {
  test("each unit is the one below it times its factor, in milliseconds", () => {
    expect(SECOND).toBe(1000);
    expect(MINUTE).toBe(60 * 1000);
    expect(HOUR).toBe(60 * 60 * 1000);
    expect(DAY).toBe(24 * 60 * 60 * 1000);
  });

  test("secondsOf counts a length of time in whole seconds", () => {
    expect(secondsOf(15 * MINUTE)).toBe(900);
    expect(secondsOf(DAY)).toBe(86_400);
  });

  test("before answers the instant that long before now", () => {
    const now = new Date("2026-01-02T00:00:00.000Z");
    expect(before(now, DAY).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});
