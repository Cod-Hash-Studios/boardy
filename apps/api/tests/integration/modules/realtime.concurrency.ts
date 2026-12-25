import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { openRealtime } from "../../helpers/realtime";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `realtime` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** An author signed in to an organization of theirs. */
async function signedInAuthor() {
  const { user: author, org } = await signInMember();
  return { author, org };
}

export const REALTIME_CASES = {
  "POST /api/v1/realtime": {
    // The stream's one write is the write budget `auth` spends before it listens.
    name: "a stream beside its person's held write budget waits for it, then opens on ready",
    run: async () => {
      const { author } = await signedInAuthor();
      const first = await openRealtime(app);
      await first.close();
      const opened = await beside(
        (tx) => tx`select key from throttle where key = ${`write:${author.id}`} for update`,
        () => openRealtime(app),
      );
      expect(opened.status).toBe(200);
      expect(await opened.next()).toEqual({ type: "ready" });
      await opened.close();
    },
  },
} satisfies Record<WriteRouteOf<"realtime">, Case>;
