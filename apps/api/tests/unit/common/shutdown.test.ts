import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { until } from "@app/testing/wait";
import { createShutdown, type ShutdownPlan } from "../../../src/common/shutdown";

/**
 * Unready, drain, listener and pool, exit. Closing the listener before the platform stops
 * routing would refuse requests still on their way.
 */
const spies: { mockRestore: () => void }[] = [];
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

function quiet() {
  spies.push(
    spyOn(console, "log").mockImplementation(() => {}),
    spyOn(console, "error").mockImplementation(() => {}),
  );
}

function plan(overrides: Partial<ShutdownPlan> = {}) {
  const steps: string[] = [];
  const exits: number[] = [];
  const shutdown = createShutdown({
    name: "test",
    drainMs: 5_000,
    stopMs: 1_000,
    markUnready: () => steps.push("unready"),
    stop: async () => {
      steps.push("stop");
    },
    close: async () => {
      steps.push("close");
    },
    exit: (code) => exits.push(code),
    sleep: async (ms) => {
      steps.push(`drain ${ms}`);
    },
    ...overrides,
  });
  return { shutdown, steps, exits };
}

describe("createShutdown", () => {
  it("turns readiness off, drains, stops, closes, then exits 0", async () => {
    quiet();
    const { shutdown, steps, exits } = plan();
    await shutdown("SIGTERM");
    expect(steps).toEqual(["unready", "drain 5000", "stop", "close"]);
    expect(exits).toEqual([0]);
  });

  it("runs once, however many signals arrive", async () => {
    quiet();
    const { shutdown, steps, exits } = plan();
    await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT")]);
    expect(steps.filter((step) => step === "stop")).toHaveLength(1);
    expect(exits).toEqual([0]);
  });

  it("reports a stop that failed and exits 1", async () => {
    quiet();
    const { shutdown, exits } = plan({
      stop: async () => {
        throw new Error("could not stop");
      },
    });
    await shutdown("SIGTERM");
    expect(exits).toEqual([1]);
  });

  it("exits 1 when the stop outlasts the drain and its own bound", async () => {
    quiet();
    const { shutdown, exits } = plan({
      drainMs: 0,
      stopMs: 20,
      stop: () => new Promise(() => {}),
    });
    void shutdown("SIGTERM");
    await until("the forced exit", async () => exits.length > 0);
    expect(exits).toEqual([1]);
  });

  it("flushes what is buffered for a vendor once stopped, then closes", async () => {
    quiet();
    const { shutdown, steps, exits } = plan({
      flushMs: 2_000,
      flush: async (timeoutMs) => {
        steps.push(`flush ${timeoutMs}`);
      },
    });
    await shutdown("SIGTERM");
    // The bound runs beside the flush, and whichever ends first lets the close go.
    expect(steps).toEqual(["unready", "drain 5000", "stop", "flush 2000", "drain 2000", "close"]);
    expect(exits).toEqual([0]);
  });

  it("closes and exits 0 when the flush outlasts its bound: a vendor down holds no stop", async () => {
    quiet();
    const { shutdown, steps, exits } = plan({
      flushMs: 2_000,
      // The flush never ends. `plan()`'s `sleep` stands for its bound passing.
      flush: () => new Promise(() => {}),
    });
    await shutdown("SIGTERM");
    expect(steps).toEqual(["unready", "drain 5000", "stop", "drain 2000", "close"]);
    expect(exits).toEqual([0]);
  });

  it("bounds the stop at what the flush leaves of stopMs, and exits 1 past it without flushing", async () => {
    quiet();
    const { shutdown, steps, exits } = plan({
      drainMs: 0,
      // The whole stop's bound is far off, so only the stop's own share ends it.
      stopMs: 10_000,
      flushMs: 9_990,
      stop: () => new Promise(() => {}),
      flush: async () => {
        steps.push("flush");
      },
    });
    void shutdown("SIGTERM");
    await until("the stop's own bound", async () => exits.length > 0, { timeoutMs: 3_000 });
    expect(exits).toEqual([1]);
    expect(steps).not.toContain("flush");
  });
});
