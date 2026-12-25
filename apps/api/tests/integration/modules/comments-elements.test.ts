import { beforeEach, describe, expect, it } from "bun:test";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import { eq, sql } from "drizzle-orm";
import { commentThreads, screens } from "../../../src/db/schema";
import { attachThreadJob } from "../../../src/modules/comments/jobs";
import { commentsMaintenance } from "../../../src/modules/comments/maintenance";
import { drawScreenImageJob } from "../../../src/modules/screens/jobs";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { runJobForTest, sendsJobs } from "../../helpers/jobs";
import { GET, keyed, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import { maquettesOf, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** The element a thread is about, found under its pin and followed in the file (CMT-13 to CMT-15). */
const app = createTestApp();
const store = startScreensStore();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  store.reset();
  startScreensStore();
});

const page = (inside: string) =>
  `<!doctype html><html><head><title>Offres</title></head><body style="margin:0"><section>${inside}</section></body></html>`;
const TITLE = '<h2 style="margin:0;height:200px">Solo</h2>';
const button = (more = "") =>
  `<button style="display:block;width:100%;height:200px"><span${more}>Demander une démo</span></button>`;

/** A screen written by the agent and drawn, by default a button of it from 200 to 400 px down. */
async function offers(first = page(TITLE + button())) {
  const { user, org } = await signInMember("owner");
  const { boardId, projectId } = await maquettesOf(org.id);
  const { secret } = await insertTestAgentLink(user.id, org.id, { projects: [projectId] });
  const path = `/api/v1/boards/${boardId}/screens/offers.html`;
  const put = async (html: string) => {
    const answer = await PUT<{ data: { id: string } }>(app, path, { html }, keyed({ secret }));
    expect(answer.status).toBeLessThan(300);
    return answer.json.data.id;
  };
  const screenId = await put(first);
  const attempt = () => ({ jobId: crypto.randomUUID(), attempt: 1 });
  const draw = () =>
    runJobForTest(drawScreenImageJob, { organizationId: org.id, screenId }, attempt());
  await draw();
  const rowOf = async () => {
    const [row] = await db.select().from(screens).where(eq(screens.id, screenId));
    if (!row) throw new Error("no screen");
    return row;
  };
  const pin = async (down = 300) => {
    const answer = await POST<{ data: ThreadDTO }>(
      app,
      `/api/v1/screens/${screenId}/threads`,
      { x: 0.5, y: down / (await rowOf()).h, body: "Trop bas" },
      withAuth(),
    );
    expect(answer.status).toBe(201);
    return answer.json.data;
  };
  const attach = (threadId: string) =>
    runJobForTest(attachThreadJob, { organizationId: org.id, threadId }, attempt());
  const thread = async () =>
    (await GET<{ data: ThreadDTO[] }>(app, `/api/v1/boards/${boardId}/threads`, withAuth())).json
      .data[0];
  const html = async () =>
    (await GET<{ data: { html: string } }>(app, path, withAgent(secret))).json.data.html;
  return { put, draw, pin, attach, thread, html, rowOf };
}

describe("the element a thread is about", () => {
  it("CMT-13, CMT-14: found under the pin, it is followed through a rewrite, then said lost", async () => {
    const { put, pin, attach, thread, html, rowOf } = await offers();
    const pinned = await pin();
    expect(pinned.element).toBeNull();
    const before = await rowOf();
    await attach(pinned.id);
    const element = (await thread())?.element;
    // The button, not the words it is dressed with.
    expect(element).toMatchObject({ kind: "button", words: "Demander une démo", lost: false });
    expect(await html()).toContain(
      `<button style="display:block;width:100%;height:200px" data-cb-id="${element?.id}">`,
    );
    // Nothing it shows changed: no image to draw again, nobody's version stale.
    const { fileKey, fileSha256, sizeBytes, loads, fileIds, ...kept } = await rowOf();
    expect(before).toMatchObject(kept);
    expect(fileSha256).not.toBe(before.fileSha256);

    await put(page(`<p>Nouveau</p>${TITLE}${button()}`));
    expect(await html()).toContain(`data-cb-id="${element?.id}"`);
    expect((await thread())?.element).toEqual(element as never);

    await put(page(TITLE));
    expect((await thread())?.element).toEqual({ ...element, lost: true } as never);
  }, 60_000);

  it("CMT-13: found below the first screen of a page sized by its viewport, that scrolls smoothly", async () => {
    const hero = '<div style="height:100vh"><h1 style="margin:0">Offres</h1></div>';
    const { pin, attach, thread, rowOf } = await offers(
      page(`<style>html{scroll-behavior:smooth}</style>${hero}${button()}`),
    );
    const { h, frameH, viewportSized } = await rowOf();
    expect([viewportSized, h]).toEqual([true, frameH + 200]);
    const pinned = await pin(h - 100);
    await attach(pinned.id);
    expect((await thread())?.element).toMatchObject({ kind: "button" });
  }, 60_000);

  it("CMT-15: a second pin on it shares its id; under a screen written since, nothing is guessed", async () => {
    const { put, draw, pin, attach, html } = await offers();
    const [first, second] = [await pin(), await pin()];
    await attach(first.id);
    await attach(second.id);
    const rows = await db.select({ element: commentThreads.element }).from(commentThreads);
    expect(rows[0]?.element).not.toBeNull();
    expect(rows[1]?.element).toEqual(rows[0]?.element as never);

    const stale = await pin();
    const other = page(`${button()}${TITLE}`);
    await put(other);
    await draw();
    const written = await html();
    await attach(stale.id);
    const [row] = await db.select().from(commentThreads).where(eq(commentThreads.id, stale.id));
    expect(row).toMatchObject({ element: null, elementSoughtAt: expect.any(Date) });
    expect(await html()).toBe(written);
  }, 60_000);

  it("CMT-15: the cleanup asks for the open threads never looked for, and those alone", async () => {
    const { pin } = await offers();
    const [old, sought, closed] = [await pin(), await pin(), await pin()];
    await db
      .update(commentThreads)
      .set({ elementSoughtAt: new Date() })
      .where(eq(commentThreads.id, sought.id));
    await db
      .update(commentThreads)
      .set({ resolvedAt: new Date() })
      .where(eq(commentThreads.id, closed.id));
    await db.execute(sql`delete from pgboss.job where name = 'comments.attach'`);
    for (const task of commentsMaintenance()) await task.run(db);
    const asked = await db.execute<{ thread: string }>(
      sql`select data->>'threadId' as thread from pgboss.job where name = 'comments.attach'`,
    );
    expect([...asked].map((one) => one.thread)).toEqual([old.id]);
  }, 60_000);
});
