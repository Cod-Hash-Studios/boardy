import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { type ApiResponse, ON_DEMAND_JOBS } from "@app/types";
import type { BoardPlayDTO } from "@app/types/modules/boards/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq, sql } from "drizzle-orm";
import { startJobSender, stopJobSender } from "../../../src/db/jobs";
import { screens, storedObjects } from "../../../src/db/schema";
import { browserInstalled, PAGE_LIFE } from "../../../src/integrations/headless-browser";
import { migrateJobs, startJobs } from "../../../src/integrations/pg-boss";
import { drawScreenImageJob, recordScreenClipJob } from "../../../src/modules/screens/jobs";
import { askClips } from "../../../src/modules/screens/maintenance";
import { drawingOf } from "../../../src/modules/screens/mappers";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { giveUpForTest, runJobForTest } from "../../helpers/jobs";
import { DELETE, GET, keyed, POST, PUT, withAuth } from "../../helpers/request";
import { maquettesOf, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** PRO-13: what moves in a screen, kept as a short silent loop, bounded in time, weight and number. */
const app = createTestApp();
const { clip: CLIP } = SCREEN_LIMITS;

beforeAll(async () => {
  await migrateJobs(jobsConnection(), ON_DEMAND_JOBS);
  await startJobSender();
});
afterAll(stopJobSender);

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

const attempt = () => ({
  jobId: crypto.randomUUID(),
  attempt: 1,
  lastAttempt: false,
  signal: new AbortController().signal,
});

/** A square that goes on crossing the screen. */
const MOVES = `<style>@keyframes cross{to{transform:translateX(200px)}}i{display:block;width:60px;height:60px;background:#e4572e;animation:cross 1s linear infinite}</style><i></i>`;
/** The same square, another colour: another file's loop. */
const MOVES_TOO = MOVES.replace("#e4572e", "#1177bb");
/** Drawn in a second, it answers nothing two seconds after it opened: its recording alone meets it. */
const HANGS = `${MOVES}<script>setTimeout(() => { for (;;) {} }, 2000)</script>`;
const ENTERS = `<style>@keyframes enter{from{opacity:0}}h1{animation:enter .4s}</style>`;

/** The drawings asked for set aside, as once they are made: a recording lets them pass. */
const noDrawings = () => db.execute(sql`delete from pgboss.job where name like 'screens.draw-%'`);

async function world() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
  const board = `/api/v1/boards/${made.boardId}`;
  const jobOf = (screenId: string) => ({ organizationId: org.id, screenId });
  /** The recording its drawing asked for. */
  const clipJobOf = async (screenId: string) => ({
    ...jobOf(screenId),
    drawingId: drawingOf(await rowOf(screenId)) ?? "",
  });
  const write = async (path: string, body: string) => {
    const answer = await PUT<ApiResponse<{ id: string }>>(
      app,
      `${board}/screens/${path}`,
      { html: screenHtml("Accueil", body) },
      keyed(link),
    );
    expect(answer.status).toBe(200);
    return answer.json.data.id;
  };
  const draw = (screenId: string) => runJobForTest(drawScreenImageJob, jobOf(screenId), attempt());
  const clipUrl = async (screenId: string) =>
    (await GET<ApiResponse<BoardPlayDTO>>(app, `${board}/play`, withAuth())).json.data.screens.find(
      ({ id }) => id === screenId,
    )?.clipUrl;
  return {
    ...made,
    org,
    write,
    draw,
    clipJobOf,
    record: async (screenId: string) => {
      const job = await clipJobOf(screenId);
      await noDrawings();
      await runJobForTest(recordScreenClipJob, job, attempt());
    },
    giveUp: async (screenId: string) =>
      giveUpForTest(recordScreenClipJob, await clipJobOf(screenId), null),
    giveUpDrawing: (screenId: string) =>
      giveUpForTest(drawScreenImageJob, { ...jobOf(screenId), again: "after-failure" }, null),
    clipUrl,
    /** Written, drawn: its clip is asked for, and not recorded yet. */
    drawn: async (path: string, body: string) => {
      const id = await write(path, body);
      await draw(id);
      return id;
    },
  };
}

const rowOf = async (id: string) => {
  const [row] = await db.select().from(screens).where(eq(screens.id, id));
  if (!row) throw new Error("no screen");
  return row;
};
/** Whether what moves in the drawing it shows was looked for. */
const looked = async (id: string) => {
  const { clipAt, imageDrawnAt } = await rowOf(id);
  return clipAt !== null && clipAt.getTime() === imageDrawnAt?.getTime();
};
const clipsKept = async () =>
  (await db.select().from(storedObjects).where(eq(storedObjects.purpose, "screens.clip"))).length;
const clipJobs = async () =>
  (
    await db.execute<{ screen: string }>(
      sql`select data->>'screenId' as screen from pgboss.job where name = 'screens.record-clip'`,
    )
  ).map(({ screen }) => screen);
/** What the cleanup asks for, those asked before set aside. */
const askedByNight = async () => {
  await db.execute(sql`delete from pgboss.job where name = 'screens.record-clip'`);
  await askClips();
  return clipJobs();
};

describe.skipIf(!browserInstalled())("PRO-13: a screen that moves", () => {
  it("has a loop once drawn, within its bounds, played by ranges at the board's address", async () => {
    const { drawn, record, clipUrl } = await world();
    const id = await drawn("home.html", MOVES);
    expect(await clipJobs()).toEqual([id]);
    expect(await clipUrl(id)).toBeNull();
    await record(id);
    const url = await clipUrl(id);
    if (!url) throw new Error("a screen that moves has no clip");
    const served = await serveScreensFile(url, "bytes=0-");
    expect(served?.status).toBe(206);
    expect(served?.headers["Content-Type"]).toBe("video/webm");
    const { clipBytes } = await rowOf(id);
    expect(served?.body.byteLength).toBe(clipBytes ?? -1);
    expect(clipBytes ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(CLIP.bytes);
    // Asked again while nothing changed, it is not recorded again.
    await record(id);
    expect(await clipsKept()).toBe(1);
    expect(await clipUrl(id)).toBe(url);
  }, 60_000);

  it("has none where nothing goes on moving, an entrance played once among them", async () => {
    const { drawn, record, clipUrl } = await world();
    const still = await drawn("still.html", "<p>Rien ne bouge.</p>");
    const enters = await drawn("enters.html", ENTERS);
    await Promise.all([record(still), record(enters)]);
    expect([await clipUrl(still), await clipUrl(enters)]).toEqual([null, null]);
    expect([await looked(still), await looked(enters)]).toEqual([true, true]);
    expect(await clipsKept()).toBe(0);
  }, 60_000);

  it("lets the drawings pass, a board's before its own, then is asked for again", async () => {
    const { drawn, write, clipJobOf, record, clipUrl } = await world();
    const id = await drawn("home.html", MOVES);
    await write("next.html", "<p>Rien ne bouge.</p>");
    await db.execute(sql`delete from pgboss.job where name = 'screens.record-clip'`);
    await runJobForTest(recordScreenClipJob, await clipJobOf(id), attempt());
    expect(await looked(id)).toBe(false);
    expect(await clipJobs()).toEqual([id]);
    // The same of a drawing found long, left to its own queue.
    await db.execute(
      sql`update pgboss.job set name = 'screens.draw-slow-image' where name = 'screens.draw-image'`,
    );
    await db.execute(sql`delete from pgboss.job where name = 'screens.draw-preview'`);
    await runJobForTest(recordScreenClipJob, await clipJobOf(id), attempt());
    expect(await looked(id)).toBe(false);
    await record(id);
    expect(await clipUrl(id)).toEqual(expect.any(String));
  }, 60_000);

  it("never shows the loop of another drawing: written again, it has none until the next is recorded", async () => {
    const { drawn, write, draw, record, clipUrl } = await world();
    const id = await drawn("home.html", MOVES);
    await record(id);
    await write("home.html", "<p>Plus rien ne bouge.</p>");
    // Its picture is still the last drawn, and so is its loop.
    expect(await clipUrl(id)).toEqual(expect.any(String));
    await draw(id);
    expect(await clipUrl(id)).toBeNull();
    await record(id);
    expect(await clipUrl(id)).toBeNull();
    expect((await rowOf(id)).clipKey).toBeNull();
  }, 60_000);

  it("is not recorded over a drawing made meanwhile", async () => {
    const { drawn, write, draw, record, clipUrl } = await world();
    const id = await drawn("home.html", MOVES);
    const late = record(id);
    await write("home.html", "<p>Plus rien ne bouge.</p>");
    await draw(id);
    await late;
    expect(await clipUrl(id)).toBeNull();
    expect(await looked(id)).toBe(false);
  }, 60_000);

  it("is not recorded of a file written meanwhile, whose drawing is still to come", async () => {
    const { drawn, write, record, clipUrl } = await world();
    const id = await drawn("home.html", "<p>Rien ne bouge.</p>");
    // Its browser is starting, so the write lands between the row's read and the page's opening.
    const recording = record(id);
    await Bun.sleep(40);
    await write("home.html", MOVES);
    await recording;
    expect(await clipUrl(id)).toBeNull();
  }, 60_000);

  it("answers at its own drawing's address alone, whose picture a browser may keep", async () => {
    const { drawn, write, draw, record, clipUrl } = await world();
    const id = await drawn("home.html", MOVES);
    await record(id);
    const first = (await clipUrl(id)) ?? "";
    expect((await serveScreensFile(first, "bytes=0-"))?.status).toBe(206);
    await write("home.html", MOVES_TOO);
    await draw(id);
    expect((await serveScreensFile(first, "bytes=0-"))?.status ?? 404).toBe(404);
    await record(id);
    expect((await serveScreensFile(first, "bytes=0-"))?.status ?? 404).toBe(404);
    expect((await serveScreensFile((await clipUrl(id)) ?? "", "bytes=0-"))?.status).toBe(206);
  }, 60_000);

  it("keeps to the board's number, two recorded at once included", async () => {
    const { boardId, drawn, record, clipUrl } = await world();
    const first = await drawn("a.html", MOVES);
    const second = await drawn("b.html", MOVES);
    const third = await drawn("c.html", MOVES);
    await record(first);
    const { clipKey } = await rowOf(first);
    // One place left: the others of the board hold the rest.
    await db.execute(sql`
      insert into screen (organization_id, board_id, page_id, title, path, file_key, file_sha256, size_bytes, x, y, w, h, clip_key)
      select organization_id, board_id, page_id, 'filler', 'filler-' || n || '.html', file_key, '0', 0, 0, 0, 390, 844, ${clipKey}
      from screen, generate_series(1, ${CLIP.perBoard - 2}) as n where id = ${first}`);
    await Promise.all([record(second), record(third)]);
    const kept = await db.$count(
      screens,
      sql`${screens.boardId} = ${boardId} and ${screens.clipKey} is not null`,
    );
    expect(kept).toBe(CLIP.perBoard);
    expect([await clipUrl(second), await clipUrl(third)].filter(Boolean)).toHaveLength(1);
    expect([await looked(second), await looked(third)]).toEqual([true, true]);
  }, 60_000);

  it("counts those in the archives, which come back with theirs", async () => {
    const { boardId, drawn, record } = await world();
    const first = await drawn("a.html", MOVES);
    await record(first);
    const { clipKey } = await rowOf(first);
    await db.execute(sql`
      insert into screen (organization_id, board_id, page_id, title, path, file_key, file_sha256, size_bytes, x, y, w, h, clip_key)
      select organization_id, board_id, page_id, 'filler', 'filler-' || n || '.html', file_key, '0', 0, 0, 0, 390, 844, ${clipKey}
      from screen, generate_series(1, ${CLIP.perBoard - 1}) as n where id = ${first}`);
    expect((await DELETE(app, `/api/v1/screens/${first}`, withAuth())).status).toBe(204);
    await record(await drawn("b.html", MOVES));
    const [archive] = await db.execute<{ id: string }>(
      sql`select id from archive_entry where subject_id = ${first}`,
    );
    const back = await POST(app, `/api/v1/archives/${archive?.id}/restore`, {}, withAuth());
    expect(back.status).toBeLessThan(300);
    const kept = await db.$count(
      screens,
      sql`${screens.boardId} = ${boardId} and ${screens.clipKey} is not null and ${screens.archivedAt} is null`,
    );
    expect(kept).toBe(CLIP.perBoard);
  }, 60_000);

  it("whose recording is given up has none, and is not asked again each night", async () => {
    const { drawn, giveUp, clipUrl } = await world();
    const id = await drawn("home.html", MOVES);
    await giveUp(id);
    expect([await clipUrl(id), await looked(id)]).toEqual([null, true]);
    expect(await askedByNight()).toEqual([]);
  }, 60_000);

  it("whose recording is given up leaves the next drawing its own", async () => {
    const { drawn, write, draw, record, clipJobOf, clipUrl } = await world();
    const id = await drawn("home.html", MOVES);
    const before = await clipJobOf(id);
    await write("home.html", MOVES_TOO);
    await draw(id);
    await giveUpForTest(recordScreenClipJob, before, null);
    await record(id);
    expect(await clipUrl(id)).toEqual(expect.any(String));
  }, 60_000);

  it("whose next drawing is given up on is not asked for again each night", async () => {
    const { drawn, write, giveUpDrawing } = await world();
    const id = await drawn("home.html", MOVES);
    await write("home.html", "<script>for (;;) {}</script>");
    await giveUpDrawing(id);
    expect(await askedByNight()).toEqual([]);
  }, 60_000);

  it("is recorded after one page's life at most of another organization's, whose screens answer nothing", async () => {
    const usual = { ...PAGE_LIFE };
    const slow = await world();
    const hung: string[] = [];
    for (const path of ["a.html", "b.html", "c.html"]) hung.push(await slow.drawn(path, HANGS));
    const id = await (await world()).drawn("home.html", "<p>Rien ne bouge.</p>");
    const order: string[] = [];
    // Its own takes seven seconds: only those that answer nothing are cut.
    PAGE_LIFE.recordMs = 10_000;
    await noDrawings();
    const jobs = await startJobs(
      jobsConnection(),
      [],
      { onError: () => undefined, onSucceeded: () => undefined, onExhausted: () => undefined },
      { pollingIntervalSeconds: 0.5, onDemand: [recordScreenClipJob] },
    );
    try {
      const until = Date.now() + 40_000;
      while (order.length < 2 && Date.now() < until) {
        for (const one of [...hung, id])
          if (!order.includes(one) && (await looked(one))) order.push(one);
        await Bun.sleep(200);
      }
    } finally {
      await jobs.stop(1_000);
      Object.assign(PAGE_LIFE, usual);
    }
    // The first one hung is not tried again, and those behind it wait for the other organization's.
    expect(order).toEqual([...hung.slice(0, 1), id]);
  }, 90_000);

  it("drawn by a release that recorded none is asked for by the cleanup, one in the archives left", async () => {
    const { drawn } = await world();
    const id = await drawn("home.html", MOVES);
    const archived = await drawn("old.html", MOVES);
    await db.update(screens).set({ archivedAt: new Date() }).where(eq(screens.id, archived));
    expect(await askedByNight()).toEqual([id]);
  }, 60_000);

  it("is recorded for its own organization alone", async () => {
    const { drawn, clipJobOf } = await world();
    const id = await drawn("home.html", MOVES);
    const { org } = await signInMember("owner");
    await noDrawings();
    await runJobForTest(
      recordScreenClipJob,
      { ...(await clipJobOf(id)), organizationId: org.id },
      attempt(),
    );
    expect(await looked(id)).toBe(false);
    expect(await clipsKept()).toBe(0);
  }, 60_000);
});
