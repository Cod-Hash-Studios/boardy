import { describe, expect, it } from "bun:test";
import { sql } from "drizzle-orm";
import { db, whileLocked } from "../../helpers/db";

/** It must fail when the race did not happen, so no race test passes without racing. */
describe("whileLocked()", () => {
  const hold = (tx: Parameters<Parameters<typeof whileLocked>[0]>[0]) =>
    tx`lock table verification in access exclusive mode`;
  const read = () => db.execute(sql`select count(*) from verification`);

  it("answers the contenders once they waited on the lock and it went", async () => {
    const [first, second] = await whileLocked(hold, () => [read(), read()], { waiters: 2 });
    expect([first, second].every(Boolean)).toBe(true);
  });

  it("fails a race whose contender ended before it waited", async () => {
    await expect(whileLocked(hold, () => Promise.resolve(1), { waiters: 1 })).rejects.toThrow(
      /ended before 1 waited on the held lock: the test raced nothing/,
    );
  });

  it("fails a race whose count never came", async () => {
    await expect(whileLocked(hold, () => [read()], { waiters: 2, timeoutMs: 300 })).rejects.toThrow(
      /2 never waited on the held lock within 300 ms/,
    );
  });

  it("fails a skip that waits on the lock", async () => {
    await expect(whileLocked(hold, () => read(), { waiters: 0 })).rejects.toThrow(
      /a contender waits on the held lock, which it was to skip/,
    );
  });
});
