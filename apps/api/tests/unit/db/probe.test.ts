import { describe, expect, it } from "bun:test";
import { createProbe } from "../../../src/db/probe";

/**
 * The API suite replaces `db/client.ts`, so the reuse window and the shared in-flight query
 * are exercised here.
 */
function counting(outcome: () => Promise<unknown>) {
  let calls = 0;
  return {
    query: () => {
      calls++;
      return outcome();
    },
    calls: () => calls,
  };
}

describe("createProbe", () => {
  it("answers true when the query succeeds and false when it throws", async () => {
    expect(await createProbe(async () => undefined, 1_000).ping()).toBe(true);
    const failing = createProbe(async () => {
      throw new Error("connect ECONNREFUSED");
    }, 1_000);
    expect(await failing.ping()).toBe(false);
  });

  it("counts a query that throws before it returns a promise as a failure", async () => {
    const probe = createProbe(() => {
      throw new Error("no connection");
    }, 1_000);
    expect(await probe.ping()).toBe(false);
  });

  it("shares one query among callers that arrive while it is in flight", async () => {
    let release: () => void = () => {};
    const query = counting(() => new Promise<void>((resolve) => (release = resolve)));
    const probe = createProbe(query.query, 1_000);

    const burst = [probe.ping(), probe.ping(), probe.ping()];
    release();
    expect(await Promise.all(burst)).toEqual([true, true, true]);
    expect(query.calls()).toBe(1);
  });

  it("reuses a result inside the window and asks again after it", async () => {
    let clock = 0;
    const query = counting(async () => undefined);
    const probe = createProbe(query.query, 1_000, () => clock);

    await probe.ping();
    clock = 999;
    await probe.ping();
    expect(query.calls()).toBe(1);

    // The control: a probe that cached forever would pass the lines above.
    clock = 1_000;
    await probe.ping();
    expect(query.calls()).toBe(2);
  });

  it("reuses a failure too, so an outage costs one query per window", async () => {
    let clock = 0;
    const query = counting(async () => {
      throw new Error("down");
    });
    const probe = createProbe(query.query, 1_000, () => clock);

    expect(await probe.ping()).toBe(false);
    clock = 500;
    expect(await probe.ping()).toBe(false);
    expect(query.calls()).toBe(1);
  });

  it("forgets its result on reset", async () => {
    const query = counting(async () => undefined);
    const probe = createProbe(query.query, 60_000);
    await probe.ping();
    probe.reset();
    await probe.ping();
    expect(query.calls()).toBe(2);
  });
});
