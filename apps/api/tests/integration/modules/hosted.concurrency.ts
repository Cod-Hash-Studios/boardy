import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { isNull } from "drizzle-orm";
import { agentLinks } from "../../../src/db/schema";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { aBoardIn, aTurn, standInRunner } from "../../helpers/hosted";
import { DELETE, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `hosted` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

const live = () => db.select().from(agentLinks).where(isNull(agentLinks.revokedAt));

/** Someone whose agent is plugged in and drew once, so the rows it writes are there. */
async function plugged(work: (at: At) => Promise<void>): Promise<void> {
  const runner = standInRunner();
  try {
    const { user, org } = await signInMember("owner");
    await POST(app, "/api/v1/hosted-agent/sign-in", { way: "plan" }, withAuth());
    await POST(app, "/api/v1/hosted-agent/sign-in/code", { code: "good#1" }, withAuth());
    const turn = aTurn(org.id, await aBoardIn(org.id));
    await POST(app, "/api/v1/hosted-agent/runs", turn, withAuth());
    await work({ userId: user.id, turn, runner });
  } finally {
    await runner.stop();
  }
}
interface At {
  userId: string;
  turn: ReturnType<typeof aTurn>;
  runner: ReturnType<typeof standInRunner>;
}

/** An act that writes no row but its budget's waits for it, then does its work once. */
const besideBudget = (
  name: string,
  key: string,
  send: (at: At) => Promise<{ status: number }>,
) => ({
  name,
  run: () =>
    plugged(async (at) => {
      const answer = await beside(
        (tx) => tx`select key from throttle where key = ${`${key}:${at.userId}`} for update`,
        () => send(at),
      );
      expect(answer.status).toBeLessThan(300);
    }),
});

export const HOSTED_CASES = {
  "POST /api/v1/hosted-agent/sign-in": besideBudget(
    "a sign-in beside its held budget waits for it, then begins",
    "hosted-signIn",
    () => POST(app, "/api/v1/hosted-agent/sign-in", { way: "plan" }, withAuth()),
  ),
  "POST /api/v1/hosted-agent/sign-in/code": besideBudget(
    "a code beside its held budget waits for it, then is passed on",
    "hosted-code",
    () => POST(app, "/api/v1/hosted-agent/sign-in/code", { code: "good#2" }, withAuth()),
  ),
  "DELETE /api/v1/hosted-agent": {
    name: "an unplugging beside its link's own change withdraws the link all the same",
    run: () =>
      plugged(async ({ userId }) => {
        const answer = await beside(
          (tx) => tx`update agent_link set name = 'Renamed' where user_id = ${userId}`,
          () => DELETE(app, "/api/v1/hosted-agent", withAuth()),
        );
        expect(answer.status).toBe(204);
        expect(await live()).toEqual([]);
      }),
  },
  "POST /api/v1/hosted-agent/runs": {
    name: "a turn beside the withdrawal of its link is given another",
    run: () =>
      plugged(async ({ userId, turn, runner }) => {
        const answer = await beside(
          (tx) => tx`update agent_link set revoked_at = now() where user_id = ${userId}`,
          () => POST(app, "/api/v1/hosted-agent/runs", turn, withAuth()),
        );
        expect(answer.status).toBe(200);
        expect(await live()).toHaveLength(1);
        const [first, second] = runner.turns.map((sent) => sent.turn.secret);
        expect(second).not.toBe(first);
      }),
  },
  "DELETE /api/v1/hosted-agent/runs/{id}": besideBudget(
    "a stop beside its person's held write budget waits for it, then stops",
    "write",
    ({ turn }) => DELETE(app, `/api/v1/hosted-agent/runs/${turn.boardId}`, withAuth()),
  ),
  "POST /api/v1/boards/{id}/hosted-run": besideBudget(
    "a stream beside its person's held write budget waits for it, then opens",
    "write",
    ({ turn }) => POST(app, `/api/v1/boards/${turn.boardId}/hosted-run`, {}, withAuth()),
  ),
} satisfies Record<WriteRouteOf<"hosted">, Case>;
