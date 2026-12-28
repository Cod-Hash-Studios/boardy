import { eq } from "drizzle-orm";
import { agentLinks } from "../../../src/db/schema";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { aBoardIn, aTurn, standInRunner } from "../../helpers/hosted";
import {
  type IsolationSuite,
  signInSender,
  type TwoOrganizations,
  twoOrganizations,
} from "../../helpers/isolation";
import { heard } from "../../helpers/live";
import { credentialHeaders, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface HostedWorld extends TwoOrganizations {
  boardId: string;
}

let runner: ReturnType<typeof standInRunner> | null = null;
export async function stopHostedRunner(): Promise<void> {
  await runner?.stop();
  runner = null;
}

/** Both have their agent plugged in: what keeps one out of a board is their access alone. */
export const hostedIsolation: IsolationSuite<HostedWorld> = {
  module: "hosted",
  async reset() {
    await resetDb();
    clearTestUser();
    await stopHostedRunner();
    runner = standInRunner();
  },
  async arrange() {
    const world = await twoOrganizations();
    for (const sender of ["insider", "outsider"] as const) {
      await signInSender(world, sender);
      await POST(app, "/api/v1/hosted-agent/sign-in/code", { code: "good#1" }, withAuth());
    }
    return { ...world, boardId: await aBoardIn(world.orgA.id) };
  },
  cases: [
    {
      operation: "POST /api/v1/hosted-agent/runs",
      async send(world, sender) {
        await signInSender(world, sender);
        const turn = aTurn(world.orgA.id, world.boardId);
        return POST(app, "/api/v1/hosted-agent/runs", turn, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (await db.select().from(agentLinks).where(eq(agentLinks.organizationId, world.orgA.id)))
          .length,
    },
    {
      operation: "POST /api/v1/boards/{id}/hosted-run",
      async send(world, sender) {
        await signInSender(world, sender);
        const left = new AbortController();
        const raw = await app.request(
          `http://localhost/api/v1/boards/${world.boardId}/hosted-run`,
          {
            method: "POST",
            headers: {
              ...credentialHeaders(),
              "content-type": "application/json",
              "sec-fetch-site": "same-origin",
            },
            body: "{}",
            signal: left.signal,
          },
        );
        const run = await heard<{ type: string }>(raw, left);
        const first = await run.next();
        await run.close();
        return { status: run.status, json: run.status === 200 ? first : run.refusal };
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      // What it would change is what its caller hears: the runner asked for a run.
      state: async () =>
        runner?.asked.filter(({ method, path }) => method === "GET" && path.endsWith("/run"))
          .length,
    },
  ],
};
