import { describe, expect, it } from "bun:test";
import { SECOND } from "@app/utils/time";
import { WORKER_STOP } from "../../../src/jobs/stop-plan";

/**
 * Past its bound the stop exits 1 with no flush and no database close. So the flush's share
 * is taken beside the stop's margin, never out of it.
 */
describe("the worker's stop", () => {
  it("leaves the stop 5 s past the attempts' end, then the flush 3 s", () => {
    const stopBound = WORKER_STOP.stopMs - WORKER_STOP.flushMs;
    expect(stopBound - WORKER_STOP.attemptsMs).toBeGreaterThanOrEqual(5 * SECOND);
    expect(WORKER_STOP.flushMs).toBeGreaterThanOrEqual(3 * SECOND);
  });

  it("ends under the host's stop grace, 35 s", () => {
    expect(WORKER_STOP.stopMs).toBeLessThan(35 * SECOND);
  });
});
