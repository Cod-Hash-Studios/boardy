import { beforeEach, describe, expect, it } from "bun:test";
import { sql } from "drizzle-orm";
import { throttle } from "../../../src/db/schema";
import { consumeThrottle } from "../../../src/modules/rate-limit";
import { db, resetDb } from "../../helpers/db";

describe("consumeThrottle", () => {
  beforeEach(resetDb);

  it("allows up to the limit inside a window, then refuses", async () => {
    const rule = { policy: "test", limit: 3, windowSeconds: 600 };
    expect((await consumeThrottle("otp:a@test.dev", rule)).allowed).toBe(true);
    expect((await consumeThrottle("otp:a@test.dev", rule)).allowed).toBe(true);
    expect((await consumeThrottle("otp:a@test.dev", rule)).allowed).toBe(true);
    expect((await consumeThrottle("otp:a@test.dev", rule)).allowed).toBe(false);
    // Another identifier has its own counter.
    expect((await consumeThrottle("otp:b@test.dev", rule)).allowed).toBe(true);
  });

  it("refuses a window the cleanup would cut short, before counting", async () => {
    // The cleanup deletes counters older than a day: a longer window would
    // start again mid-flight.
    const rule = { policy: "test", limit: 3, windowSeconds: 24 * 60 * 60 };
    expect(await consumeThrottle("otp:a@test.dev", rule).then(() => "counted", String)).toMatch(
      /shorter than/,
    );
    expect(await db.select().from(throttle)).toEqual([]);
  });

  it("says how long to wait when it refuses", async () => {
    const rule = { policy: "test", limit: 1, windowSeconds: 600 };
    expect((await consumeThrottle("wait", rule)).allowed).toBe(true);

    const refused = await consumeThrottle("wait", rule);
    expect(refused.allowed).toBe(false);
    if (refused.allowed) throw new Error("expected a refusal");
    expect(refused.throttled.retryAfterSeconds).toBeGreaterThan(590);
    expect(refused.throttled.retryAfterSeconds).toBeLessThanOrEqual(600);
    // The policy feeds the `RateLimit` header fields.
    expect(refused.throttled).toMatchObject({ policy: "test", limit: 1, windowSeconds: 600 });
  });

  it("never says to wait longer than the window, whatever the clocks disagree by", async () => {
    // A window stamped in the future, relative to the database's `now()` so
    // the test holds whatever the clocks disagree by.
    await db.insert(throttle).values({
      key: "skew",
      count: 999,
      windowStart: sql`now() + interval '300 seconds'`,
    });
    const refused = await consumeThrottle("skew", { policy: "test", limit: 1, windowSeconds: 60 });
    if (refused.allowed) throw new Error("expected a refusal");
    expect(refused.throttled.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(refused.throttled.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it("rounds a sub-second remainder up to one second, never to zero", async () => {
    // `Retry-After: 0` invites the retry. The exact-zero case of the floor
    // cannot be produced reliably on a wall clock.
    const rule = { policy: "test", limit: 1, windowSeconds: 60 };
    await db.insert(throttle).values({
      key: "floor",
      count: 999,
      // Half a second before the window ends; the call has that long to land.
      windowStart: sql`now() - interval '59.5 seconds'`,
    });
    const refused = await consumeThrottle("floor", rule);
    if (refused.allowed) throw new Error("expected a refusal");
    expect(refused.throttled.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it("opens a new window once the previous one has elapsed", async () => {
    const rule = { policy: "test", limit: 1, windowSeconds: 60 };
    await db.insert(throttle).values({
      key: "k",
      count: 999,
      // Comfortably past the window rather than 100 ms past it.
      windowStart: sql`now() - interval '120 seconds'`,
    });
    expect((await consumeThrottle("k", rule)).allowed).toBe(true);
    // The second call in the fresh window proves the counter restarted.
    expect((await consumeThrottle("k", rule)).allowed).toBe(false);
  });

  it("keeps counting inside a window that has not elapsed", async () => {
    // The control: a `case` that always reset would pass the test above.
    const rule = { policy: "test", limit: 1, windowSeconds: 60 };
    await db
      .insert(throttle)
      .values({ key: "live", count: 1, windowStart: sql`now() - interval '1 second'` });
    expect((await consumeThrottle("live", rule)).allowed).toBe(false);
  });
});
