import { beforeEach, describe, expect, it } from "bun:test";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import { eq } from "drizzle-orm";
import { commentThreads, member, notifications, screens, shares } from "../../../src/db/schema";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestUser,
  type TestUser,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { sendsJobs } from "../../helpers/jobs";
import { DELETE, GET, POST, withAgent, withAuth } from "../../helpers/request";
import { maquettesOf, screenOn } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { commentsIsolation } from "./comments.isolation";

/** `comments`: threads pinned on a screen, answered, handed to an agent, resolved (CMT-01 to CMT-12). */
const app = createTestApp();

const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });

// An answer notifies: its delivery is a job enqueued in the write.
sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

/** Camille, owner, signed in on Maquettes app, one screen on its first page. */
async function maquettes() {
  const { user, org } = await signInMember("owner", { person: { name: "Camille" } });
  const { projectId, boardId, pageId } = await maquettesOf(org.id);
  const screenId = await screenOn(org.id, boardId, pageId);
  return { camille: user, org, projectId, boardId, pageId, screenId };
}

const signIn = (person: TestUser, organizationId: string) =>
  setTestUser(person, createTestSession(person.id, { activeOrganizationId: organizationId }));

/** Another member of the organization, signed in. */
async function join(organizationId: string, role: string, name: string): Promise<TestUser> {
  const person = await insertTestUser({ name });
  await addTestMember(organizationId, person.id, role);
  await signIn(person, organizationId);
  return person;
}

async function pin(screenId: string, body = "Le bouton est trop bas"): Promise<ThreadDTO> {
  const answer = await POST(
    app,
    `/api/v1/screens/${screenId}/threads`,
    { x: 0.25, y: 0.5, body },
    withAuth(),
  );
  expect(answer.status).toBe(201);
  expectSuccess<ThreadDTO>(answer.json);
  return answer.json.data;
}

async function threadsOf(boardId: string, state?: "resolved", options = withAuth()) {
  const answer = await GET(app, `/api/v1/boards/${boardId}/threads`, {
    ...options,
    query: state ? { state } : undefined,
  });
  expect(answer.status).toBe(200);
  expectSuccess<ThreadDTO[]>(answer.json);
  return answer.json.data;
}

describe("a thread pinned on a screen", () => {
  it("CMT-01, CMT-02: a board with none says none, and a thread pinned shows where it is, with its first remark", async () => {
    const { camille, boardId, pageId, screenId } = await maquettes();
    expect(await threadsOf(boardId)).toEqual([]);
    const thread = await pin(screenId);
    expect(thread).toMatchObject({
      boardId,
      screen: { id: screenId, title: "Accueil", pageId },
      x: 0.25,
      y: 0.5,
      handedTo: null,
      handedByMe: false,
      handledAt: null,
      resolvedAt: null,
    });
    expect(thread.comments).toHaveLength(1);
    expect(thread.comments[0]).toMatchObject({
      author: { id: camille.id, name: "Camille", agent: null },
      body: "Le bouton est trop bas",
    });
    expect((await threadsOf(boardId)).map((one) => one.id)).toEqual([thread.id]);
  });

  it("refuses a place outside the screen, an empty remark, and a screen that is not there", async () => {
    const { screenId } = await maquettes();
    for (const body of [
      { x: 1.2, y: 0.5, body: "Ici" },
      { x: 0.5, y: 0.5, body: "   " },
    ]) {
      const answer = await POST(app, `/api/v1/screens/${screenId}/threads`, body, withAuth());
      expect(answer.status).toBe(400);
      expectFail(answer.json, "VALIDATION_ERROR");
    }
    const nowhere = await POST(
      app,
      `/api/v1/screens/${crypto.randomUUID()}/threads`,
      { x: 0.5, y: 0.5, body: "Ici" },
      withAuth(),
    );
    expect(nowhere.status).toBe(404);
    expectFail(nowhere.json, "SCREEN_NOT_FOUND");
  });

  it("CMT-03: an answer follows in the thread, and those who wrote in it before are notified, never its own writer", async () => {
    const { camille, org, boardId, screenId } = await maquettes();
    const thread = await pin(screenId);
    await join(org.id, "editor", "Julian");
    const answer = await POST(
      app,
      `/api/v1/threads/${thread.id}/comments`,
      { body: "Je le remonte" },
      withAuth(),
    );
    expect(answer.status).toBe(200);
    expectSuccess<ThreadDTO>(answer.json);
    expect(answer.json.data.comments.map((one) => [one.author.name, one.body])).toEqual([
      ["Camille", "Le bouton est trop bas"],
      ["Julian", "Je le remonte"],
    ]);
    const told = await db
      .select({ userId: notifications.userId, type: notifications.type })
      .from(notifications);
    expect(told).toEqual([{ userId: camille.id, type: "comment_reply" }]);
    expect((await threadsOf(boardId))[0]?.comments).toHaveLength(2);
  });

  it("CMT-03, CMT-12: who may no longer open the board is told of no answer, and the others still are", async () => {
    const { camille, org, projectId, boardId, screenId } = await maquettes();
    const elsewhere = await maquettesOf(org.id);
    const say = (id: string) =>
      POST(app, `/api/v1/threads/${id}/comments`, { body: "Vu" }, withAuth());
    const thread = await pin(screenId);
    const guests = [];
    for (const name of ["Julian", "Léa", "Jérôme"]) {
      const person = await insertTestUser({ name });
      await addTestMember(org.id, person.id, "guest");
      const [held] = await db.select().from(member).where(eq(member.userId, person.id));
      const memberId = held?.id ?? "";
      const [share] = await db
        .insert(shares)
        .values({ organizationId: org.id, projectId, boardId, memberId, access: "comment" })
        .returning({ id: shares.id });
      await signIn(person, org.id);
      expect((await say(thread.id)).status).toBe(200);
      guests.push({ person, memberId, shareId: share?.id ?? "" });
    }
    const [julian, lea, jerome] = guests;
    // Julian left the organization; Léa keeps a share, of another project; Jérôme his own.
    await db.delete(member).where(eq(member.id, julian?.memberId ?? ""));
    await db.delete(shares).where(eq(shares.id, lea?.shareId ?? ""));
    await db.insert(shares).values({
      organizationId: org.id,
      projectId: elsewhere.projectId,
      memberId: lea?.memberId ?? "",
      access: "edit",
    });
    await db.delete(notifications);
    await signIn(camille, org.id);
    expect((await say(thread.id)).status).toBe(200);
    const told = await db
      .select({ userId: notifications.userId, organizationId: notifications.organizationId })
      .from(notifications);
    // Its organization is named, so its delivery asks again whether he still belongs to it.
    expect(told).toEqual([{ userId: jerome?.person.id ?? "", organizationId: org.id }]);
  });

  it("CMT-07: who may only look reads the threads and writes none", async () => {
    const { org, boardId, screenId } = await maquettes();
    const thread = await pin(screenId);
    await join(org.id, "viewer", "Léa");
    expect((await threadsOf(boardId)).map((one) => one.id)).toEqual([thread.id]);
    for (const refused of [
      await POST(
        app,
        `/api/v1/screens/${screenId}/threads`,
        { x: 0.5, y: 0.5, body: "Moi" },
        withAuth(),
      ),
      await POST(app, `/api/v1/threads/${thread.id}/comments`, { body: "Moi" }, withAuth()),
      await POST(app, `/api/v1/threads/${thread.id}/resolve`, undefined, removed),
    ]) {
      expect(refused.status).toBe(403);
      expectFail(refused.json, "FORBIDDEN");
    }
  });

  it("CMT-08: resolved, a thread leaves the open ones and stays readable among the resolved; reopened, it is back", async () => {
    const { boardId, screenId } = await maquettes();
    const thread = await pin(screenId);
    const resolved = await POST(app, `/api/v1/threads/${thread.id}/resolve`, undefined, removed);
    expect(resolved.status).toBe(200);
    expectSuccess<ThreadDTO>(resolved.json);
    expect(resolved.json.data.resolvedAt).not.toBeNull();
    expect(await threadsOf(boardId)).toEqual([]);
    expect((await threadsOf(boardId, "resolved")).map((one) => one.id)).toEqual([thread.id]);
    const reopened = await POST(app, `/api/v1/threads/${thread.id}/reopen`, undefined, removed);
    expect(reopened.status).toBe(200);
    expect((await threadsOf(boardId)).map((one) => one.id)).toEqual([thread.id]);
    expect(await threadsOf(boardId, "resolved")).toEqual([]);
  });

  it("CMT-11: a thread goes to the archives with its screen, comes back with it, and is erased with it", async () => {
    const { boardId, screenId } = await maquettes();
    const thread = await pin(screenId);
    await db.update(screens).set({ archivedAt: new Date() }).where(eq(screens.id, screenId));
    expect(await threadsOf(boardId)).toEqual([]);
    const hidden = await POST(
      app,
      `/api/v1/threads/${thread.id}/comments`,
      { body: "?" },
      withAuth(),
    );
    expect(hidden.status).toBe(404);
    expectFail(hidden.json, "THREAD_NOT_FOUND");
    await db.update(screens).set({ archivedAt: null }).where(eq(screens.id, screenId));
    expect((await threadsOf(boardId)).map((one) => one.id)).toEqual([thread.id]);
    await db.delete(screens).where(eq(screens.id, screenId));
    expect(await db.select().from(commentThreads)).toEqual([]);
  });

  it("reads a board's threads in as many statements for five as for one", async () => {
    const { boardId, screenId } = await maquettes();
    await pin(screenId);
    const one = await countStatements(() => threadsOf(boardId));
    for (const body of ["Deux", "Trois", "Quatre", "Cinq"]) await pin(screenId, body);
    expect(await threadsOf(boardId)).toHaveLength(5);
    expect(await countStatements(() => threadsOf(boardId))).toBe(one);
  });
});

describe("a thread handed to an agent", () => {
  it("CMT-04, CMT-06: handed to one's own link, it waits in the agent's queue until the agent says it handled, with what it did", async () => {
    const { camille, org, projectId, boardId, screenId } = await maquettes();
    const thread = await pin(screenId);
    const link = await insertTestAgentLink(camille.id, org.id, {
      projects: [projectId],
      name: "Claude Code · MacBook",
    });
    const handed = await POST(
      app,
      `/api/v1/threads/${thread.id}/hand`,
      { agentLinkId: link.id },
      withAuth(),
    );
    expect(handed.status).toBe(200);
    expectSuccess<ThreadDTO>(handed.json);
    expect(handed.json.data).toMatchObject({
      handedTo: { id: link.id, name: "Claude Code · MacBook" },
      handedByMe: true,
      handledAt: null,
    });

    const queue = await GET(app, "/api/v1/agent/threads", withAgent(link.secret));
    expect(queue.status).toBe(200);
    expectSuccess<ThreadDTO[]>(queue.json);
    expect(queue.json.data.map((one) => one.id)).toEqual([thread.id]);

    // A person says nothing handled: the agent holding it alone.
    const byHand = await POST(app, `/api/v1/threads/${thread.id}/handled`, {}, withAuth());
    expect(byHand.status).toBe(403);
    expectFail(byHand.json, "THREAD_NOT_HANDED_TO_YOU");

    const done = await POST(
      app,
      `/api/v1/threads/${thread.id}/handled`,
      { comment: "Bouton remonté de 24 px" },
      withAgent(link.secret),
    );
    expect(done.status).toBe(200);
    expectSuccess<ThreadDTO>(done.json);
    expect(done.json.data.handledAt).not.toBeNull();
    expect(done.json.data.resolvedAt).toBeNull();
    expect(done.json.data.comments.at(-1)).toMatchObject({
      author: { id: camille.id, name: "Camille", agent: "Claude Code · MacBook" },
      body: "Bouton remonté de 24 px",
    });
    const after = await GET(app, "/api/v1/agent/threads", withAgent(link.secret));
    expectSuccess<ThreadDTO[]>(after.json);
    expect(after.json.data).toEqual([]);
    expect((await threadsOf(boardId))[0]?.handledAt).not.toBeNull();
  });

  it("CMT-04: nobody hands a thread to someone else's agent, nor to a withdrawn one", async () => {
    const { camille, org, projectId, screenId } = await maquettes();
    const thread = await pin(screenId);
    const withdrawn = await insertTestAgentLink(camille.id, org.id, {
      projects: [projectId],
      revokedAt: new Date(),
    });
    const julian = await join(org.id, "editor", "Julian");
    const his = await insertTestAgentLink(julian.id, org.id, { projects: [projectId] });
    await signIn(camille, org.id);
    for (const agentLinkId of [his.id, withdrawn.id, crypto.randomUUID()]) {
      const answer = await POST(
        app,
        `/api/v1/threads/${thread.id}/hand`,
        { agentLinkId },
        withAuth(),
      );
      expect(answer.status).toBe(403);
      expectFail(answer.json, "AGENT_LINK_NOT_YOURS");
    }
  });

  it("CMT-09: who handed it takes it back, and who may edit; another who may only comment does not", async () => {
    const { camille, org, projectId, screenId } = await maquettes();
    const thread = await pin(screenId);
    const lea = await join(org.id, "commenter", "Léa");
    const hers = await insertTestAgentLink(lea.id, org.id, { projects: [projectId] });
    const handed = await POST(
      app,
      `/api/v1/threads/${thread.id}/hand`,
      { agentLinkId: hers.id },
      withAuth(),
    );
    expect(handed.status).toBe(200);

    await join(org.id, "commenter", "Noé");
    const refused = await DELETE(app, `/api/v1/threads/${thread.id}/hand`, removed);
    expect(refused.status).toBe(403);
    expectFail(refused.json, "FORBIDDEN");

    await signIn(camille, org.id);
    const taken = await DELETE(app, `/api/v1/threads/${thread.id}/hand`, removed);
    expect(taken.status).toBe(200);
    expectSuccess<ThreadDTO>(taken.json);
    expect(taken.json.data.handedTo).toBeNull();
  });

  it("CMT-10: a link withdrawn holds no thread any more", async () => {
    const { camille, org, projectId, boardId, screenId } = await maquettes();
    const thread = await pin(screenId);
    const link = await insertTestAgentLink(camille.id, org.id, { projects: [projectId] });
    await POST(app, `/api/v1/threads/${thread.id}/hand`, { agentLinkId: link.id }, withAuth());
    expect((await threadsOf(boardId))[0]?.handedTo?.id).toBe(link.id);
    const withdrawn = await DELETE(app, `/api/v1/agent-links/${link.id}`, removed);
    expect(withdrawn.status).toBe(204);
    expect((await threadsOf(boardId))[0]).toMatchObject({ handedTo: null, handedByMe: false });
  });

  it("an agent reads, pins and answers within its scope, its remarks named as its own", async () => {
    const { camille, org, projectId, boardId, screenId } = await maquettes();
    const link = await insertTestAgentLink(camille.id, org.id, {
      projects: [projectId],
      name: "Claude Code · MacBook",
    });
    const pinned = await POST(
      app,
      `/api/v1/screens/${screenId}/threads`,
      { x: 0.1, y: 0.9, body: "Le pied de page déborde" },
      withAgent(link.secret),
    );
    expect(pinned.status).toBe(201);
    expectSuccess<ThreadDTO>(pinned.json);
    expect(pinned.json.data.comments[0]?.author).toEqual({
      id: camille.id,
      name: "Camille",
      agent: "Claude Code · MacBook",
    });
    const read = await threadsOf(boardId, undefined, withAgent(link.secret));
    expect(read.map((one) => one.id)).toEqual([pinned.json.data.id]);
  });
});

describeIsolation(commentsIsolation);
