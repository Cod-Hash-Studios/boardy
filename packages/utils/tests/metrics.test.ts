import { describe, expect, it } from "bun:test";
import { monitorEventLoopDelay } from "node:perf_hooks";
import fc from "fast-check";
import { megabytes, processMetrics, sameToken, watchEventLoop } from "../src/metrics";
import { readUntil } from "./helpers/wait";

const TOKEN = "metrics-test-token-0000000000000000000000";

describe("sameToken", () => {
  it("accepts the token, and refuses none, another, or one of another length, without throwing", () => {
    expect(sameToken(TOKEN, TOKEN)).toBe(true);
    expect(sameToken(undefined, TOKEN)).toBe(false);
    expect(sameToken(null, TOKEN)).toBe(false);
    expect(sameToken("", TOKEN)).toBe(false);
    expect(sameToken("x".repeat(TOKEN.length), TOKEN)).toBe(false);
    expect(sameToken(`${TOKEN}0`, TOKEN)).toBe(false);
    expect(sameToken(TOKEN.slice(1), TOKEN)).toBe(false);
  });

  it("refuses every other string, of any length, by property", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 128 }), (given) => {
        expect(sameToken(given, TOKEN)).toBe(given === TOKEN);
      }),
      { numRuns: 2000 },
    );
  });
});

describe("megabytes", () => {
  it("converts bytes to megabytes to one decimal, a heap just after a collection included", () => {
    expect(megabytes(0)).toBe(0);
    expect(megabytes(0.13 * 1024 * 1024)).toBe(0.1);
    expect(megabytes(0.5 * 1024 * 1024)).toBe(0.5);
    expect(megabytes(1024 * 1024)).toBe(1);
    expect(megabytes(123.456 * 1024 * 1024)).toBe(123.5);
  });
});

describe("processMetrics", () => {
  it("names the release, or unknown without one", () => {
    expect(processMetrics("f3128de").version).toBe("f3128de");
    expect(processMetrics(undefined).version).toBe("unknown");
  });

  it("reads the process's uptime, memory and lag in the monitor' units", () => {
    const metrics = processMetrics(undefined);
    expect(metrics.uptimeSeconds).toBeGreaterThanOrEqual(0);
    // The heap depends on the last collection, so only its shape is checked.
    for (const mb of [metrics.memory.rssMb, metrics.memory.heapUsedMb]) {
      expect(Number.isFinite(mb)).toBe(true);
      expect(mb).toBeGreaterThanOrEqual(0);
    }
    expect(Number.isFinite(metrics.eventLoopLagMs)).toBe(true);
    expect(metrics.errors.last15min).toBeGreaterThanOrEqual(0);
  });

  it("still reads the loop once another histogram of the process is disabled", async () => {
    watchEventLoop();
    // pg-boss does this as it stops, and Bun shares one sampler for all.
    const other = monitorEventLoopDelay({ resolution: 10 });
    other.enable();
    other.disable();
    const lag = () => processMetrics(undefined).eventLoopLagMs;
    // The first tick only sets a baseline.
    expect(await readUntil(lag, (read) => read > 0)).toBeGreaterThan(0);
    Bun.sleepSync(200);
    expect(await readUntil(lag, (read) => read > 100)).toBeGreaterThan(100);
  });
});
