import { beforeEach, describe, expect, it } from "bun:test";
import { SCREENS_JOBS } from "@app/types/modules/screens/jobs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq, isNotNull, sql } from "drizzle-orm";
import { archiveEntries, boardFiles } from "../../../src/db/schema";
import { grantAccess, withTransaction } from "../../../src/db/tenant";
import { spendThrottle } from "../../../src/modules/rate-limit";
import { holdFiles } from "../../../src/modules/screens";
import { sweepBoardFiles } from "../../../src/modules/screens/maintenance";
import { PAGE_BOUNDS } from "../../../src/modules/screens/parts";
import { UPLOADS } from "../../../src/modules/screens/service/budget";
import type { ObjectKey } from "../../../src/modules/storage";
import { expectFail } from "../../helpers/assertions";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { DELETE, GET, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import {
  base64,
  fillScreens,
  maquettesOf,
  ONE_PIXEL_PNG,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/**
 * What the beta's 5 GB counts: a file of a live board, and one waiting in
 * the archives until its purge, never one removed; and a board's image no object names leaves the store.
 */
const app = createTestApp();
const store = startScreensStore();

sendsJobs(SCREENS_JOBS);

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  store.reset();
  startScreensStore();
});

type Answer<T> = { data: T; code?: string; detail?: string };
const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });
const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });
let agentSecret = "";
const agentKey = () =>
  withAgent(agentSecret, { headers: { "idempotency-key": crypto.randomUUID() } });

async function pomelo() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
  agentSecret = link.secret;
  return { user, org, link, ...made };
}

async function bytes(): Promise<number> {
  return (await GET<Answer<{ bytes: number }>>(app, "/api/v1/organization/bounds", withAuth())).json
    .data.bytes;
}

async function send(boardId: string): Promise<string> {
  const sent = await POST<Answer<{ fileKey: string }>>(
    app,
    `/api/v1/boards/${boardId}/files`,
    { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
    key(),
  );
  expect(sent.status).toBe(201);
  return sent.json.data.fileKey;
}

type Changes = { applied: number; skipped: { id: string; reason: string }[] };

function change(pageId: string, changes: Record<string, unknown>[]) {
  return POST<Answer<Changes>>(app, `/api/v1/pages/${pageId}/changes`, { changes }, key());
}

const place = (pageId: string, fileKey: string, id = crypto.randomUUID()) =>
  change(pageId, [
    {
      op: "create",
      id,
      kind: "object",
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      object: { kind: "image", fileKey },
    },
  ]);

async function entryOf(subjectId: string): Promise<string> {
  const [entry] = await db
    .select()
    .from(archiveEntries)
    .where(eq(archiveEntries.subjectId, subjectId));
  return entry?.id ?? "";
}

const size = ONE_PIXEL_PNG.byteLength;

/** Past its 24 hours unused, as the database's clock judges it. */
async function age(fileKey: string) {
  await db.execute(
    sql`update board_file set unused_since = now() - interval '25 hours' where file_key = ${fileKey}`,
  );
}

describe("what the bound counts", () => {
  it("an image sent counts, placed it counts, removed it counts until its file leaves the store", async () => {
    const { boardId, pageId } = await pomelo();
    const fileKey = await send(boardId);
    expect(await bytes()).toBe(size);
    const id = crypto.randomUUID();
    await place(pageId, fileKey, id);
    expect(await bytes()).toBe(size);
    await change(pageId, [{ op: "remove", id }]);
    // Removed, its file stays in the store a day, and counts meanwhile (the sweep's test below).
    expect(await bytes()).toBe(size);
  });

  it("a page archived keeps its images in the bound until its purge, and its restore counts nothing twice", async () => {
    const { boardId } = await pomelo();
    const made = await POST<Answer<{ id: string }>>(
      app,
      `/api/v1/boards/${boardId}/pages`,
      { name: "Brouillons", position: 1 },
      key(),
    );
    const draftId = made.json.data.id;
    await place(draftId, await send(boardId));
    expect(await bytes()).toBe(size);
    expect((await DELETE(app, `/api/v1/pages/${draftId}`, removed)).status).toBe(204);
    // Archived, it keeps its room: writing, archiving and writing again cannot pass the 5 GB.
    expect(await bytes()).toBe(size);
    const restored = await POST(
      app,
      `/api/v1/archives/${await entryOf(draftId)}/restore`,
      undefined,
      withAuth(),
    );
    expect(restored.status).toBe(200);
    expect(await bytes()).toBe(size);
  }, 30_000);

  it("BRD-06: a zone purged lets go of the files its images named alone, never of one still shown", async () => {
    const { boardId, pageId } = await pomelo();
    const [alone, shared] = [await send(boardId), await send(boardId)];
    const zone = crypto.randomUUID();
    const inZone = (fileKey: string) => ({
      op: "create",
      id: crypto.randomUUID(),
      kind: "object",
      object: { kind: "image", fileKey },
      parentId: zone,
      ...{ x: 0, y: 0, w: 100, h: 100 },
    });
    await change(pageId, [
      { op: "create", id: zone, kind: "zone", x: 0, y: 0, w: 500, h: 500 },
      inZone(alone),
      inZone(shared),
    ]);
    await place(pageId, shared, crypto.randomUUID());
    await change(pageId, [{ op: "remove", id: zone }]);
    const unused = async () =>
      (await db.select().from(boardFiles).where(isNotNull(boardFiles.unusedSince))).map(
        (file) => file.fileKey as string,
      );
    // It can come back: its images keep their files while it waits.
    expect(await unused()).toEqual([]);
    const purged = await DELETE(app, `/api/v1/archives/${await entryOf(zone)}`, removed);
    expect(purged.status).toBe(204);
    expect(await unused()).toEqual([alone]);
  });

  it("a project archived keeps its assets, sheet and images in the bound; restored, they count once", async () => {
    const { boardId, pageId, projectId } = await pomelo();
    await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      agentKey(),
    );
    await PUT(app, `/api/v1/projects/${projectId}/variables`, { css: ":root{}" }, agentKey());
    await place(pageId, await send(boardId));
    const before = await bytes();
    expect(before).toBe(size * 2 + 7);
    expect((await DELETE(app, `/api/v1/projects/${projectId}`, removed)).status).toBe(204);
    expect(await bytes()).toBe(before);
    const restored = await POST(
      app,
      `/api/v1/archives/${await entryOf(projectId)}/restore`,
      undefined,
      withAuth(),
    );
    expect(restored.status).toBe(200);
    expect(await bytes()).toBe(before);
  });

  it("an image removed then put back under its own id comes back whole, its file counted again", async () => {
    const { boardId, pageId } = await pomelo();
    const fileKey = await send(boardId);
    const id = crypto.randomUUID();
    await place(pageId, fileKey, id);
    await change(pageId, [{ op: "remove", id }]);
    expect(await bytes()).toBe(size);
    const again = await place(pageId, fileKey, id);
    expect(again.status).toBe(200);
    expect(again.json.data.skipped).toEqual([]);
    expect(await bytes()).toBe(size);
    const page = (
      await GET<Answer<{ nodes: { id: string; object: { fileKey?: string } | null }[] }>>(
        app,
        `/api/v1/pages/${pageId}`,
        withAuth(),
      )
    ).json.data;
    expect(page.nodes.find((node) => node.id === id)?.object?.fileKey).toBe(fileKey);
    await sweepBoardFiles();
    expect((await db.select().from(boardFiles)).map((row) => row.fileKey as string)).toEqual([
      fileKey,
    ]);
  });

  it("an image placed again adds nothing to the bound: its file counted since it was sent", async () => {
    const { boardId, pageId, org } = await pomelo();
    const fileKey = await send(boardId);
    const id = crypto.randomUUID();
    await place(pageId, fileKey, id);
    await change(pageId, [{ op: "remove", id }]);
    await fillScreens(org.id, boardId, pageId, 1, SCREEN_LIMITS.boundBytes);
    const before = await bytes();
    const again = await place(pageId, fileKey);
    expect(again.status).toBe(200);
    // Its file never left the bound: placed again, it adds nothing, past the bound or not.
    expect(again.json.data.skipped).toEqual([]);
    expect(await bytes()).toBe(before);
  });
});

/** Every way an agent writes a file through the API, its bytes in the request. */
const waysOf = ({ boardId, projectId }: { boardId: string; projectId: string }) => {
  const image = { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) };
  const board = `/api/v1/boards/${boardId}`;
  return {
    screen: () =>
      PUT(app, `${board}/screens/home.html`, { html: "<p>a</p>", title: "A" }, agentKey()),
    part: () => PUT(app, `${board}/parts/nav.html`, { html: "<p>a</p>" }, agentKey()),
    sheet: () =>
      PUT(app, `/api/v1/projects/${projectId}/variables`, { css: ":root{}" }, agentKey()),
    asset: () => PUT(app, `/api/v1/projects/${projectId}/assets/logo.png`, image, agentKey()),
    file: () => POST(app, `${board}/files`, image, agentKey()),
  };
};

describe("what is refused never reached the store", () => {
  it("past the organization's bound", async () => {
    const world = await pomelo();
    await fillScreens(world.org.id, world.boardId, world.pageId, 1, SCREEN_LIMITS.boundBytes);
    for (const [way, write] of Object.entries(waysOf(world))) {
      const refused = await write();
      expect([way, refused.status]).toEqual([way, 403]);
      expectFail(refused.json, "ORGANIZATION_BOUNDS_REACHED");
    }
    expect(store.requests).toEqual([]);
  });

  it("past what its link sends in half an hour, base64 as the rest; a person's own file is", async () => {
    const world = await pomelo();
    await spendThrottle([UPLOADS.key(world.link.id)], UPLOADS.rule);
    for (const [way, write] of Object.entries(waysOf(world))) {
      const refused = await write();
      expect([way, refused.status]).toEqual([way, 429]);
      expectFail(refused.json, "RATE_LIMITED");
    }
    expect(store.requests).toEqual([]);
    await send(world.boardId);
  });

  it("past what an organization places in half an hour, a copy as a video, whoever asks", async () => {
    const world = await pomelo();
    const { boardId, projectId, org } = world;
    expect((await waysOf(world).asset()).status).toBeLessThan(300);
    expect((await waysOf(world).screen()).status).toBeLessThan(300);
    await spendThrottle([UPLOADS.placedKey(org.id)], UPLOADS.rule);
    const stored = store.requests.length;
    const board = `/api/v1/boards/${boardId}`;
    const video = { mediaType: "video/mp4", size: 3, sha256: "0".repeat(64), data: "AAAA" };
    for (const refused of [
      await POST(app, `${board}/files`, { asset: "logo.png" }, key()),
      await POST(app, `${board}/videos`, video, key()),
      await POST(app, `${board}/copies`, { projectId, name: "Copie" }, key()),
    ]) {
      expect(refused.status).toBe(429);
      expectFail(refused.json, "RATE_LIMITED");
    }
    expect(store.requests).toHaveLength(stored);
  });

  it("a screen its parts would make too large, by their number or their weight", async () => {
    const { boardId } = await pomelo();
    const part = await PUT(
      app,
      `/api/v1/boards/${boardId}/parts/nav.html`,
      { html: "x".repeat(SCREEN_LIMITS.partBytes) },
      agentKey(),
    );
    expect(part.status).toBeLessThan(300);
    const stored = store.requests.length;
    const include = (name: string) => `<boardy-part src="parts/${name}.html"/>`;
    const write = (html: string) =>
      PUT(app, `/api/v1/boards/${boardId}/screens/home.html`, { html, title: "A" }, agentKey());
    for (const html of [
      include("none").repeat(PAGE_BOUNDS.includes + 1),
      include("nav").repeat(16),
    ]) {
      const refused = await write(html);
      expect(refused.status).toBe(413);
      expectFail(refused.json, "FILE_TOO_LARGE");
    }
    expect(store.requests).toHaveLength(stored);
    expect((await write(include("nav").repeat(3))).status).toBe(200);
  });
});

describe("a board's image no object names leaves", () => {
  it("is deleted once unused for 24 hours, kept before", async () => {
    const { boardId, pageId } = await pomelo();
    const fileKey = await send(boardId);
    const id = crypto.randomUUID();
    await place(pageId, fileKey, id);
    await change(pageId, [{ op: "remove", id }]);
    await sweepBoardFiles();
    expect(await db.select().from(boardFiles)).toHaveLength(1);
    await age(fileKey);
    await sweepBoardFiles();
    expect(await db.select().from(boardFiles)).toHaveLength(0);
  });

  it("keeps one an object of an archived page names, and the page's restore shows it whole", async () => {
    const { boardId } = await pomelo();
    const made = await POST<Answer<{ id: string }>>(
      app,
      `/api/v1/boards/${boardId}/pages`,
      { name: "Brouillons", position: 1 },
      key(),
    );
    const archived = await send(boardId);
    await place(made.json.data.id, archived);
    await DELETE(app, `/api/v1/pages/${made.json.data.id}`, removed);
    await age(archived);
    await sweepBoardFiles();
    expect((await db.select().from(boardFiles)).map((row) => row.fileKey as string)).toEqual([
      archived,
    ]);
    const restored = await POST(
      app,
      `/api/v1/archives/${await entryOf(made.json.data.id)}/restore`,
      undefined,
      withAuth(),
    );
    expect(restored.status).toBe(200);
    expect(await bytes()).toBe(size);
  });

  it("keeps one a version names, and one a live object names", async () => {
    const { boardId, pageId, org } = await pomelo();
    const live = await send(boardId);
    await place(pageId, live);
    const versioned = await send(boardId);
    await withTransaction((tx) =>
      holdFiles(
        grantAccess(org.id, "job-payload"),
        crypto.randomUUID(),
        [versioned as ObjectKey],
        tx,
      ),
    );
    for (const one of [live, versioned]) await age(one);
    await sweepBoardFiles();
    expect((await db.select().from(boardFiles)).map((row) => row.fileKey as string).sort()).toEqual(
      [live, versioned].sort(),
    );
    const again = await place(pageId, versioned);
    expect(again.json.data.skipped).toEqual([]);
  });

  it("a board restored from the archives after more than 24 hours shows its images whole", async () => {
    const { boardId, pageId } = await pomelo();
    const shown = await send(boardId);
    await place(pageId, shown);
    const undone = await send(boardId);
    const id = crypto.randomUUID();
    await place(pageId, undone, id);
    await change(pageId, [{ op: "remove", id }]);
    expect((await DELETE(app, `/api/v1/boards/${boardId}`, removed)).status).toBe(204);
    await db.execute(
      sql`update board_file set unused_since = now() - interval '25 hours' where unused_since is not null`,
    );
    await sweepBoardFiles();
    expect((await db.select().from(boardFiles)).map((row) => row.fileKey as string).sort()).toEqual(
      [shown, undone].sort(),
    );
    const restored = await POST(
      app,
      `/api/v1/archives/${await entryOf(boardId)}/restore`,
      undefined,
      withAuth(),
    );
    expect(restored.status).toBe(200);
    // Both files the store kept count: the one shown, and the one its archive kept past the day.
    expect(await bytes()).toBe(size * 2);
    const again = await place(pageId, shown);
    expect(again.json.data.skipped).toEqual([]);
  });

  it("an image placed after its file left is passed over as gone", async () => {
    const { boardId, pageId } = await pomelo();
    const fileKey = await send(boardId);
    await age(fileKey);
    await sweepBoardFiles();
    const late = await place(pageId, fileKey);
    expect(late.json.data.skipped.map((one) => one.reason)).toEqual(["gone"]);
  });
});
