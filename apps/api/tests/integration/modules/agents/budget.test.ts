import { beforeEach, describe, expect, it } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { throttleBucket } from "../../../../src/db/schema";
import { AGENT_BUDGET, spendAgentBudget } from "../../../../src/modules/auth";
import { type BucketRule, spendBuckets } from "../../../../src/modules/rate-limit";
import { db, resetDb, whileLocked } from "../../../helpers/db";

/**
 * A link's write budget: two token buckets, the link's and its
 * organization's, spent together or not at all, on the database's clock.
 */

const link = (id: string, burst = 3): BucketRule => ({
  key: `agent-link:${id}`,
  policy: "agent-link",
  perMinute: 60,
  burst,
});
const organization = (id: string, burst = 10): BucketRule => ({
  key: `agent-organization:${id}`,
  policy: "agent-organization",
  perMinute: 60,
  burst,
});

const tokensOf = async (key: string) =>
  (await db.select().from(throttleBucket).where(eq(throttleBucket.key, key)))[0]?.tokens ?? null;

beforeEach(async () => {
  await resetDb();
});

describe("spendBuckets", () => {
  it("a new link's first write passes: its rows inserted full, committed before the lock", async () => {
    const result = await spendBuckets([link("a"), organization("o")]);
    expect(result.allowed).toBe(true);
    expect(Math.round((await tokensOf("agent-link:a")) ?? -1)).toBe(2);
    expect(Math.round((await tokensOf("agent-organization:o")) ?? -1)).toBe(9);
  });

  it("passes again after the cleanup deleted its rows: a missing row is a full bucket", async () => {
    for (let i = 0; i < 3; i += 1) await spendBuckets([link("a"), organization("o")]);
    await db.delete(throttleBucket);
    expect((await spendBuckets([link("a"), organization("o")])).allowed).toBe(true);
  });

  it("refuses once the link's bucket is empty, with the seconds until it holds one", async () => {
    for (let i = 0; i < 3; i += 1)
      expect((await spendBuckets([link("a"), organization("o")])).allowed).toBe(true);
    const refused = await spendBuckets([link("a"), organization("o")]);
    expect(refused.allowed).toBe(false);
    if (refused.allowed) return;
    expect(refused.throttled.policy).toBe("agent-link");
    expect(refused.throttled.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it("refused by the organization's ceiling, spends neither row", async () => {
    await spendBuckets([link("a"), organization("o")]);
    await db
      .update(throttleBucket)
      .set({ tokens: 0, refilledAt: sql`now()` })
      .where(eq(throttleBucket.key, "agent-organization:o"));
    const before = await tokensOf("agent-link:a");
    const refused = await spendBuckets([link("a"), organization("o")]);
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) expect(refused.throttled.policy).toBe("agent-organization");
    expect(Math.floor((await tokensOf("agent-link:a")) ?? -1)).toBe(Math.floor(before ?? -2));
  });

  it("two connections spending one link's last token: one is refused", async () => {
    await spendBuckets([link("a", 1), organization("o")]);
    await db
      .update(throttleBucket)
      .set({ tokens: 1, refilledAt: sql`now() + interval '1 hour'` })
      .where(eq(throttleBucket.key, "agent-link:a"));
    const answers = await Promise.all([
      spendBuckets([link("a", 1), organization("o")]),
      spendBuckets([link("a", 1), organization("o")]),
    ]);
    expect(answers.map((answer) => answer.allowed).sort()).toEqual([false, true]);
  });

  it("a statement that waited on the lock refills from the later write, never negatively", async () => {
    await spendBuckets([link("a", 1), organization("o")]);
    const answer = await whileLocked(
      async (tx) => {
        await tx`select 1 from throttle_bucket where key in ('agent-link:a', 'agent-organization:o') order by key for update`;
      },
      () => spendBuckets([link("a", 1), organization("o")]),
      {
        waiters: 1,
        // Written after the contender's statement began: its now() is older than this refill.
        meanwhile: (tx) =>
          tx`update throttle_bucket set tokens = 1, refilled_at = clock_timestamp() + interval '2 seconds' where key = 'agent-link:a'`,
      },
    );
    expect(answer.allowed).toBe(true);
  });

  it("many links of one organization at once: locked in the order of their keys, no deadlock", async () => {
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        spendBuckets([organization("o", 100), link(`l${i % 4}`, 100)]),
      ),
    );
    expect(answers.every((answer) => answer.allowed)).toBe(true);
  });
});

describe("a link's budget, as the bearer's step spends it", () => {
  it("is 600 a minute with a burst of 500 for a link, 2,000 for its organization", () => {
    expect(AGENT_BUDGET.link).toMatchObject({ perMinute: 600, burst: 500 });
    expect(AGENT_BUDGET.organization).toMatchObject({ perMinute: 2000, burst: 2000 });
  });

  it("refused, answers 429 with Retry-After, its policy, and one sentence", async () => {
    await spendAgentBudget("l", "o");
    await db
      .update(throttleBucket)
      .set({ tokens: 0, refilledAt: sql`now()` })
      .where(eq(throttleBucket.key, "agent-link:l"));
    try {
      await spendAgentBudget("l", "o");
      throw new Error("not refused");
    } catch (error) {
      const refusal = error as {
        code?: string;
        message: string;
        options?: { headers?: Record<string, string> };
      };
      expect(refusal.code).toBe("RATE_LIMITED");
      expect(Number(refusal.options?.headers?.["Retry-After"])).toBeGreaterThanOrEqual(1);
      expect(refusal.options?.headers?.["RateLimit-Policy"]).toStartWith('"agent-link"');
      expect(refusal.message).toMatch(
        /^This agent link's write budget is spent: retry in \d+ seconds?\.$/,
      );
    }
  });
});
