import { afterEach, expect, it } from "bun:test";
import { GET } from "@/app/api/health/route";
import { delayStop, draining, type Signals } from "@/lib/drain";

/** A process's `SIGTERM` listeners and a timer, by hand: the test owns when each runs. */
function stopping() {
  const listeners = new Set<(signal: NodeJS.Signals) => void>();
  const signals: Signals = {
    listeners: () => [...listeners],
    off: (_signal, listener) => listeners.delete(listener),
    on: (_signal, listener) => listeners.add(listener),
  };
  const scheduled: { run: () => void; ms: number }[] = [];
  return {
    signals,
    later: (run: () => void, ms: number) => scheduled.push({ run, ms }),
    scheduled,
    signal: () => {
      for (const listener of [...listeners]) listener("SIGTERM");
    },
  };
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, Symbol.for("app.web.draining"));
});

it("keeps serving through the drain, health at 503, and hands Next its stop after it", async () => {
  const stop = stopping();
  const closed: string[] = [];
  stop.signals.on("SIGTERM", (signal) => closed.push(signal));
  delayStop(20_000, stop.signals, stop.later);
  expect((await GET()).status).toBe(200);

  stop.signal();

  expect(closed).toEqual([]);
  expect(draining()).toBe(true);
  const health = await GET();
  expect([health.status, await health.json()]).toEqual([503, { status: "draining" }]);
  expect(stop.scheduled.map(({ ms }) => ms)).toEqual([20_000]);
  stop.scheduled[0]?.run();
  expect(closed).toEqual(["SIGTERM"]);
});
