import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { HostedRunEvent } from "@app/types/modules/hosted/dto";
import { eq, isNull, sql } from "drizzle-orm";
import { agentLinks, auditLog, boards, member, shares } from "../../../src/db/schema";
import { setRunner } from "../../../src/integrations/runner";
import { eraseAccount } from "../../../src/modules/auth/erasure";
import { hostedEraseJob } from "../../../src/modules/hosted/erasure";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { createTestSession, insertTestUser } from "../../helpers/factories";
import { aBoardIn, aTurn, standInRunner } from "../../helpers/hosted";
import { describeIsolation } from "../../helpers/isolation";
import { runJobForTest, sendsJobs } from "../../helpers/jobs";
import { heard } from "../../helpers/live";
import { DELETE, GET, POST, withAgent, withAuth } from "../../helpers/request";
import { maquettesOf, screenOn } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { hostedIsolation, stopHostedRunner } from "./hosted.isolation";

/** `hosted`: a person's own Claude Code, run on a machine of ours for them alone (HST). */
const app = createTestApp();
sendsJobs();

let runner: ReturnType<typeof standInRunner>;
beforeEach(async () => {
  await resetDb();
  clearTestUser();
  runner = standInRunner();
});
afterEach(async () => {
  await runner.stop();
  await stopHostedRunner();
});

const HOME = "/api/v1/hosted-agent";
const plug = (code = "good#1") => POST(app, `${HOME}/sign-in/code`, { code }, withAuth());
const run = (turn: object) => POST(app, `${HOME}/runs`, turn, withAuth());
const liveLinks = () => db.select().from(agentLinks).where(isNull(agentLinks.revokedAt));

async function follow(boardId: string) {
  const left = new AbortController();
  const raw = await app.request(`http://localhost/api/v1/boards/${boardId}/hosted-run`, {
    method: "POST",
    headers: {
      ...withAuth().headers,
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: "{}",
    signal: left.signal,
  });
  const stream = await heard<HostedRunEvent>(raw, left);
  const events: HostedRunEvent[] = [];
  for (let event = await stream.next(); event; event = await stream.next()) events.push(event);
  return { status: stream.status, refusal: stream.refusal, events };
}

describe("plugging in", () => {
  it("HST-01, HST-02: gives the provider's address, takes its code, and says the plan", async () => {
    await signInMember();
    const before = await GET<ApiResponse<unknown>>(app, HOME, withAuth());
    expectSuccess(before.json);
    expect(before.json.data).toEqual({ state: "signed-out", plan: null });
    const begun = await POST<ApiResponse<unknown>>(
      app,
      `${HOME}/sign-in`,
      { way: "plan" },
      withAuth(),
    );
    expect(begun.json.data).toEqual({ address: "https://claude.ai/oauth/authorize?z-1" });
    const done = await plug();
    expect(done.status).toBe(200);
    expect(done.json).toEqual({ data: { state: "ready", plan: "max" } });
  });

  it("HST-03: half a code and a refused one each say so", async () => {
    await signInMember();
    const half = await plug("good");
    expect(half.status).toBe(400);
    expectFail(half.json, "HOSTED_CODE_INCOMPLETE");
    expectFail((await plug("bad#1")).json, "HOSTED_CODE_REFUSED");
    expectFail((await plug("two words")).json, "VALIDATION_ERROR");
    expectFail(
      (await POST(app, `${HOME}/sign-in`, { way: "google" }, withAuth())).json,
      "VALIDATION_ERROR",
    );
  });

  it("HST-10: the code is in no row, no log, no answer, whatever the runner does with it", async () => {
    await signInMember();
    const CODE = "bad#a-code-nobody-may-find";
    const said: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      spyOn(console, level).mockImplementation((...given) => void said.push(given.join(" "))),
    );
    const logging = createTestApp({ logger: true });
    const send = (code: unknown) => POST(logging, `${HOME}/sign-in/code`, { code }, withAuth());
    // Refused, refused by its form, then with a runner that breaks and repeats what it was sent.
    for (const code of [CODE, `${CODE} two`, { [CODE]: 1 }, CODE.repeat(200)])
      said.push(JSON.stringify((await send(code)).json));
    runner.status = 500;
    const broken = await send(CODE);
    expect(broken.status).toBe(503);
    said.push(JSON.stringify(broken.json));
    setRunner({ url: "http://127.0.0.1:1", token: "t".repeat(40) });
    const absent = await send(CODE);
    expect(absent.status).toBe(503);
    said.push(JSON.stringify(absent.json));
    for (const spy of spies) spy.mockRestore();
    expect(said.length).toBeGreaterThan(6);
    const tables = await db.execute<{ name: string }>(
      sql`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`,
    );
    expect(tables.length).toBeGreaterThan(20);
    for (const { name } of tables)
      said.push(JSON.stringify(await db.execute(sql.raw(`select t::text from ${name} t`))));
    expect(said.join("\n")).not.toContain("a-code-nobody-may-find");
  });

  it("HST-11: tries are counted for each person", async () => {
    await signInMember();
    for (let tries = 0; tries < 20; tries++) await plug("bad#1");
    const late = await plug("bad#1");
    expect(late.status).toBe(429);
    expect(late.raw.headers.get("retry-after")).not.toBeNull();
    await signInMember();
    expect((await plug()).status).toBe(200);
  });
});

describe("a turn", () => {
  it("HST-05: draws with a link of the person's own, made once and given for the turn", async () => {
    const { user, org } = await signInMember();
    const boardId = await aBoardIn(org.id);
    await plug();
    expect((await run({ ...aTurn(org.id, boardId), brief: true })).json).toEqual({
      data: { ok: true },
    });
    await run(aTurn(org.id, boardId, "Warmer"));
    const [brief, turn] = runner.turns;
    expect(brief?.turn).toMatchObject({ boardId, words: "Draw a page", brief: true, links: [] });
    expect(turn?.turn.connector).toEndWith("/api/mcp");
    expect(turn?.turn.secret).toBe(brief?.turn.secret as string);
    // The person is a fingerprint to it.
    expect(JSON.stringify(runner.asked)).not.toContain(user.id);

    const [link, ...others] = await liveLinks();
    expect(others).toEqual([]);
    expect(link).toMatchObject({
      userId: user.id,
      whole: true,
      capabilities: ["write_screens", "arrange", "manage", "comment"],
    });
    // Its token opens the board, and no row holds it.
    const secret = turn?.turn.secret ?? "";
    expect((await GET(app, `/api/v1/boards/${boardId}`, withAgent(secret))).status).toBe(200);
    expect(JSON.stringify([link, await db.select().from(auditLog)])).not.toContain(secret);
    // Nor does it open these doors.
    expect((await GET(app, HOME, withAgent(secret))).status).toBe(401);
    expect(
      (await POST(app, `${HOME}/runs`, aTurn(org.id, boardId), withAgent(secret))).status,
    ).toBe(401);
  });

  it("CMT-17: a remark given to it is handed to its link, which the turn names", async () => {
    const { org } = await signInMember();
    const { boardId, pageId } = await maquettesOf(org.id);
    const pinned = await POST<ApiResponse<{ id: string }>>(
      app,
      `/api/v1/screens/${await screenOn(org.id, boardId, pageId)}/threads`,
      { x: 0.5, y: 0.5, body: "Too low" },
      withAuth(),
    );
    expectSuccess(pinned.json);
    const thread = pinned.json.data.id;
    await plug();
    expect((await run({ ...aTurn(org.id, boardId, "Too low"), thread })).json).toEqual({
      data: { ok: true },
    });
    expect(runner.turns[0]?.turn).toMatchObject({ words: "Too low", thread });
    const secret = runner.turns[0]?.turn.secret ?? "";
    const queue = await GET<ApiResponse<{ id: string }[]>>(
      app,
      "/api/v1/agent/threads",
      withAgent(secret),
    );
    expectSuccess(queue.json);
    expect(queue.json.data.map(({ id }) => id)).toEqual([thread]);
    // One that is not there starts nothing.
    expect((await run({ ...aTurn(org.id, boardId), thread: crypto.randomUUID() })).status).toBe(
      404,
    );
    expect(runner.turns).toHaveLength(1);
  });

  it("HST-06: the right to change the board is read at each turn", async () => {
    const { org } = await signInMember();
    const boardId = await aBoardIn(org.id);
    const guest = await insertTestUser();
    const memberId = crypto.randomUUID();
    await db.insert(member).values({
      id: memberId,
      organizationId: org.id,
      userId: guest.id,
      role: "guest",
      createdAt: new Date(),
    });
    const [board] = await db.select().from(boards).where(eq(boards.id, boardId));
    await db.insert(shares).values({
      organizationId: org.id,
      projectId: board?.projectId ?? "",
      boardId,
      memberId,
      access: "edit",
    });
    await setTestUser(guest, createTestSession(guest.id, { activeOrganizationId: org.id }));
    await plug();
    expect((await run(aTurn(org.id, boardId))).status).toBe(200);
    await db.update(shares).set({ access: "comment" }).where(eq(shares.memberId, memberId));
    const narrowed = await run(aTurn(org.id, boardId));
    expect(narrowed.status).toBe(403);
    expect((await follow(boardId)).status).toBe(403);
    expect(runner.turns).toHaveLength(1);
  });

  it("signed out, nothing starts and no link is made", async () => {
    const { org } = await signInMember();
    const answer = await run(aTurn(org.id, await aBoardIn(org.id)));
    expect(answer.json).toEqual({ data: { ok: false, fault: "signed-out" } });
    expect(await liveLinks()).toEqual([]);
    expect(runner.turns).toEqual([]);
  });

  it("HST-07: its stream is the caller's own, and ends once they may no longer change the board", async () => {
    const { user, org } = await signInMember();
    const boardId = await aBoardIn(org.id);
    const going: HostedRunEvent = {
      type: "run",
      run: {
        boardId,
        agent: "claude-code",
        running: true,
        startedAt: new Date().toISOString(),
        moments: [{ kind: "asked", words: "Draw" }],
      },
    };
    runner.events = [going, { type: "heartbeat" }, going];
    expect((await follow(boardId)).events).toEqual(runner.events);
    runner.between = async () => {
      await db.delete(member).where(eq(member.userId, user.id));
    };
    expect((await follow(boardId)).events).toEqual([going]);
  });

  it("HST-12: an operator acting as someone sees nothing of it", async () => {
    const { user, org } = await signInMember();
    const boardId = await aBoardIn(org.id);
    const operator = await insertTestUser({ role: "admin" });
    await setTestUser(
      user,
      createTestSession(user.id, { activeOrganizationId: org.id, impersonatedBy: operator.id }),
    );
    expect((await GET(app, HOME, withAuth())).status).toBe(403);
    expect((await follow(boardId)).status).toBe(403);
    expect(runner.asked).toEqual([]);
  });
});

describe("unplugging", () => {
  it("HST-08: erases the folder, then withdraws the link", async () => {
    const { org } = await signInMember();
    const boardId = await aBoardIn(org.id);
    await plug();
    await run(aTurn(org.id, boardId));
    const secret = runner.turns[0]?.turn.secret ?? "";
    expect((await DELETE(app, HOME, withAuth())).status).toBe(204);
    expect(runner.plugged.size).toBe(0);
    expect(await liveLinks()).toEqual([]);
    expect((await GET(app, `/api/v1/boards/${boardId}`, withAgent(secret))).status).toBe(401);
  });

  it("a runner that does not answer leaves the link, to be asked again", async () => {
    const { org } = await signInMember();
    await plug();
    await run(aTurn(org.id, await aBoardIn(org.id)));
    runner.status = 500;
    expect((await DELETE(app, HOME, withAuth())).status).toBe(503);
    expect(await liveLinks()).toHaveLength(1);
  });

  it("HST-09: a deleted account's folder is erased by its job", async () => {
    const { user } = await signInMember();
    await plug();
    expect(runner.plugged.size).toBe(1);
    await eraseAccount(user, null);
    const [job] = await db.execute<{ data: { userId: string } }>(
      sql`select data from pgboss.job where name = 'hosted.erase'`,
    );
    expect(job?.data).toEqual({ userId: user.id });
    await runJobForTest(hostedEraseJob, job?.data, { jobId: crypto.randomUUID(), attempt: 1 });
    expect(runner.plugged.size).toBe(0);
  });
});

it("HST-13: with no runner, nothing of it is served", async () => {
  const { org } = await signInMember();
  const boardId = await aBoardIn(org.id);
  setRunner(null);
  for (const answer of [
    await GET(app, HOME, withAuth()),
    await POST(app, `${HOME}/sign-in`, { way: "plan" }, withAuth()),
    await plug(),
    await run(aTurn(org.id, boardId)),
    await DELETE(app, `${HOME}/runs/${boardId}`, withAuth()),
    await DELETE(app, HOME, withAuth()),
  ]) {
    expect(answer.status).toBe(404);
    expectFail(answer.json, "HOSTED_AGENT_OFF");
  }
  expect((await follow(boardId)).refusal?.code).toBe("HOSTED_AGENT_OFF");
});

describeIsolation(hostedIsolation);
