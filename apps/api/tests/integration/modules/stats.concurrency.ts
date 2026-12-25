import { expect } from "bun:test";
import { ANALYTICS_EVENTS, CONSENT_VERSION, type WriteRouteOf } from "@app/types";
import { consentCookieValue } from "@app/utils/consent";
import { env } from "../../../src/config/env";
import { statsRawEvents, statsRawViews, statsSalts } from "../../../src/db/schema";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { POST } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `stats` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** A second replica's first view waits on the uncommitted salt, then hashes under it. */
async function firstViewBesideAnother(path: string, body: Record<string, unknown>) {
  const held = "e".repeat(64);
  const agent = "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0";
  const answer = await beside(
    (tx) =>
      tx`insert into stats_salts (day, salt) values ((timezone(${env.STATS_TIME_ZONE}, now()))::date, ${held})`,
    async () =>
      POST(
        app,
        path,
        { platform: "web", pattern: "/", entry: "/", ...body },
        {
          headers: {
            "x-forwarded-for": "203.0.113.50",
            "user-agent": agent,
            cookie: `consent=${consentCookieValue({ choice: "granted", version: CONSENT_VERSION, decidedAt: Date.now() })}`,
          },
        },
      ),
  );
  expect(answer.status).toBe(204);
  expect((await db.select().from(statsSalts)).map((row) => row.salt)).toEqual([held]);
  return new Bun.CryptoHasher("sha256")
    .update([held, "203.0.113.50", agent].join("\u0000"))
    .digest("hex");
}

export const STATS_CASES = {
  "POST /api/v1/stats/views": {
    name: "two replicas' first views of a day share one salt",
    run: async () => {
      const visitor = await firstViewBesideAnother("/api/v1/stats/views", {});
      const rows = await db.select({ visitor: statsRawViews.visitor }).from(statsRawViews);
      expect(rows).toEqual([{ visitor }]);
    },
  },
  "POST /api/v1/stats/events": {
    name: "an event beside another replica's first view hashes under the salt it committed",
    run: async () => {
      // Any registered name. A fork that declares none refuses before any write.
      const [name] = Object.keys(ANALYTICS_EVENTS);
      if (name === undefined) {
        const refused = await POST(app, "/api/v1/stats/events", {
          platform: "web",
          pattern: "/",
          entry: "/",
          name: "no_event",
        });
        expect(refused.status).toBe(400);
        expect(await db.select().from(statsSalts)).toEqual([]);
        return;
      }
      const visitor = await firstViewBesideAnother("/api/v1/stats/events", { name });
      const rows = await db.select({ visitor: statsRawEvents.visitor }).from(statsRawEvents);
      expect(rows).toEqual([{ visitor }]);
    },
  },
} satisfies Record<WriteRouteOf<"stats">, Case>;
