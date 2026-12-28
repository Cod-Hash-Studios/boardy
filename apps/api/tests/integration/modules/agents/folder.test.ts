import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { LiveEvent } from "@app/types/modules/live/dto";
import { SCREENS_JOBS } from "@app/types/modules/screens/jobs";
import { eq, sql } from "drizzle-orm";
import {
  agentLinks,
  archiveEntries,
  auditLog,
  boardPages,
  boards,
  screens,
  statsActivityDays,
  throttleBucket,
} from "../../../../src/db/schema";
import { setLiveTimings } from "../../../../src/modules/live";
import { readBoardToken } from "../../../../src/modules/screens/addresses";
import { serveScreensFile } from "../../../../src/modules/screens/origin";
import { expectError, expectFail } from "../../../helpers/assertions";
import { clearTestUser, signInMember } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import {
  addTestMember,
  insertTestAgentLink,
  insertTestUser,
  insertTestZone,
} from "../../../helpers/factories";
import { sendsJobs } from "../../../helpers/jobs";
import { type Heard, openAgentRoom } from "../../../helpers/live";
import { DELETE, GET, POST, PUT, withAgent, withAuth } from "../../../helpers/request";
import {
  base64,
  maquettesOf,
  ONE_PIXEL_PNG,
  screenHtml,
  startScreensStore,
} from "../../../helpers/screens";
import { createTestApp } from "../../../helpers/test-app";

/**
 * The synced folder's routes as an agent link calls them:
 * the four writes an agent's alone, the outline and the variables' read, and the plants of a write
 * open to a bearer.
 */
const app = createTestApp();
startScreensStore();

sendsJobs(SCREENS_JOBS);

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

type Answer<T> = { data: T; code?: string; detail?: string };
interface Screen {
  id: string;
  path: string;
  sha256: string;
  url: string;
  writtenByAgent: boolean;
}
interface Outline {
  boardId: string;
  projectId: string;
  name: string;
  screens: {
    id: string;
    path: string;
    title: string;
    pageId: string;
    page: string;
    sections: string[];
    sha256: string;
    warnings: { kind: string; [key: string]: unknown }[];
    missingParts: string[];
    writtenByAgent: boolean;
  }[];
  parts: { path: string; sha256: string; usedBy: string[] }[];
  variables: { path: string; sha256: string | null };
  assets: { path: string; sha256: string; size: number; url: string }[];
}

const keyed = (secret: string, key: string = crypto.randomUUID()) =>
  withAgent(secret, { headers: { "idempotency-key": key } });

/** Nathaniel, owner of Cod'Hash, Pomelo and its board Maquettes app; his folder's link over Pomelo. */
async function nathaniel(role: "owner" | "viewer" = "owner") {
  const { user, org } = await signInMember(role);
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
  return { user, org, ...made, link };
}

function putScreen(secret: string, boardId: string, path: string, html: string, key?: string) {
  return PUT<Answer<Screen>>(
    app,
    `/api/v1/boards/${boardId}/screens/${path}`,
    { html },
    keyed(secret, key),
  );
}

describe("AGT-02: the folder writes and reads through its link", () => {
  it("AGT-02: writes a screen, a part, the sheet and an asset, and reads them back in the board's outline", async () => {
    const w = await nathaniel();
    const sectionId = await insertTestZone(w.org.id, w.pageId, { w: 4000 });
    const part = await PUT<Answer<{ sha256: string }>>(
      app,
      `/api/v1/boards/${w.boardId}/parts/nav.html`,
      { html: "<nav>Menu</nav>" },
      keyed(w.link.secret),
    );
    expect(part.status).toBe(200);
    const sheet = await PUT<Answer<{ sha256: string }>>(
      app,
      `/api/v1/projects/${w.projectId}/variables`,
      { css: ":root{--brand:#f60}" },
      keyed(w.link.secret),
    );
    expect(sheet.status).toBe(200);
    const asset = await PUT<Answer<{ sha256: string }>>(
      app,
      `/api/v1/projects/${w.projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      keyed(w.link.secret),
    );
    expect(asset.status).toBe(200);
    const home = await PUT<Answer<Screen>>(
      app,
      `/api/v1/boards/${w.boardId}/screens/home.html`,
      {
        html: screenHtml(
          "Accueil",
          '<boardy-part src="parts/nav.html"></boardy-part><boardy-part src="parts/footer.html"></boardy-part><script src="http://cdn.example.com/app.js"></script>',
        ),
        parentId: sectionId,
      },
      keyed(w.link.secret),
    );
    expect(home.status).toBe(200);

    const outline = await GET<Answer<Outline>>(
      app,
      `/api/v1/boards/${w.boardId}/outline`,
      withAgent(w.link.secret),
    );
    expect(outline.status).toBe(200);
    const data = outline.json.data;
    expect(data).toMatchObject({
      boardId: w.boardId,
      projectId: w.projectId,
      name: "Maquettes app",
    });
    expect(data.screens).toHaveLength(1);
    expect(data.screens[0]).toMatchObject({
      id: home.json.data.id,
      path: "home.html",
      title: "home",
      pageId: w.pageId,
      page: "Page 1",
      sections: ["Onboarding"],
      sha256: home.json.data.sha256,
      missingParts: ["parts/footer.html"],
      writtenByAgent: true,
    });
    expect(data.screens[0]?.warnings).toHaveLength(1);
    expect(data.parts).toEqual([
      { path: "parts/nav.html", sha256: part.json.data.sha256, usedBy: ["home.html"] },
    ]);
    expect(data.variables).toEqual({ path: "variables.css", sha256: sheet.json.data.sha256 });
    expect(data.assets).toHaveLength(1);
    expect(data.assets[0]).toMatchObject({
      path: "assets/logo.png",
      sha256: asset.json.data.sha256,
      size: ONE_PIXEL_PNG.byteLength,
    });
    // The asset is read at the board's signed address, since no route reads one.
    const served = await serveScreensFile(data.assets[0]?.url ?? "");
    expect(served?.headers["Content-Type"]).toBe("image/png");

    const variables = await GET<Answer<{ path: string; css: string; sha256: string | null }>>(
      app,
      `/api/v1/projects/${w.projectId}/variables`,
      withAgent(w.link.secret),
    );
    expect(variables.status).toBe(200);
    expect(variables.json.data).toEqual({
      path: "variables.css",
      css: ":root{--brand:#f60}",
      sha256: sheet.json.data.sha256,
    });
    // A person reads the same outline and sheet, by parity.
    expect((await GET(app, `/api/v1/boards/${w.boardId}/outline`, withAuth())).status).toBe(200);
  });

  it("names an asset or the sheet a screen links while missing, and forgets it once it arrives, with no new write of the screen", async () => {
    const w = await nathaniel();
    const home = await putScreen(
      w.link.secret,
      w.boardId,
      "home.html",
      screenHtml(
        "Accueil",
        '<link rel="stylesheet" href="variables.css"><img src="assets/logo.png" alt="">',
      ),
    );
    expect(home.status).toBe(200);
    const read = async () =>
      (
        await GET<Answer<Outline>>(
          app,
          `/api/v1/boards/${w.boardId}/outline`,
          withAgent(w.link.secret),
        )
      ).json.data.screens[0]?.warnings;
    expect(await read()).toEqual([
      { kind: "variables_missing" },
      { kind: "asset_missing", path: "assets/logo.png" },
    ]);
    await PUT(
      app,
      `/api/v1/projects/${w.projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      keyed(w.link.secret),
    );
    expect(await read()).toEqual([{ kind: "variables_missing" }]);
    await PUT(
      app,
      `/api/v1/projects/${w.projectId}/variables`,
      { css: ":root{--brand:#f60}" },
      keyed(w.link.secret),
    );
    expect(await read()).toEqual([]);
  });

  it("answers an empty sheet, its hash null, before any is written", async () => {
    const w = await nathaniel();
    const variables = await GET<Answer<{ path: string; css: string; sha256: string | null }>>(
      app,
      `/api/v1/projects/${w.projectId}/variables`,
      withAgent(w.link.secret),
    );
    expect(variables.json.data).toEqual({ path: "variables.css", css: "", sha256: null });
    const outline = await GET<Answer<Outline>>(
      app,
      `/api/v1/boards/${w.boardId}/outline`,
      withAgent(w.link.secret),
    );
    expect(outline.json.data).toMatchObject({
      screens: [],
      parts: [],
      assets: [],
      variables: { path: "variables.css", sha256: null },
    });
  });
});

describe("AGT-08: the agent's change shown on the board and in the audit", () => {
  it("AGT-08: a screen written by a link is the agent's, its row and its audit entry naming the link", async () => {
    const w = await nathaniel();
    const written = await putScreen(w.link.secret, w.boardId, "home.html", screenHtml("Accueil"));
    expect(written.status).toBe(200);
    expect(written.json.data.writtenByAgent).toBe(true);
    const [row] = await db
      .select({ by: screens.writtenByAgentLinkId })
      .from(screens)
      .where(eq(screens.id, written.json.data.id));
    expect(row?.by).toBe(w.link.id);
    const [entry] = await db
      .select({
        kind: auditLog.actorKind,
        actorId: auditLog.actorId,
        link: auditLog.actorAgentLinkId,
      })
      .from(auditLog)
      .where(eq(auditLog.action, "screen.written"));
    expect(entry).toEqual({ kind: "agent", actorId: w.user.id, link: w.link.id });
  });
});

describe("the person exception removed (§5)", () => {
  it("a person writes no screen, no part, no sheet and no asset: 403, an agent's write alone", async () => {
    const w = await nathaniel();
    const asPerson = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });
    const answers = [
      await PUT(app, `/api/v1/boards/${w.boardId}/screens/home.html`, { html: "x" }, asPerson()),
      await PUT(app, `/api/v1/boards/${w.boardId}/parts/nav.html`, { html: "x" }, asPerson()),
      await PUT(app, `/api/v1/projects/${w.projectId}/variables`, { css: "" }, asPerson()),
      await PUT(
        app,
        `/api/v1/projects/${w.projectId}/assets/logo.png`,
        { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
        asPerson(),
      ),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(403);
      expectFail(answer.json, "FORBIDDEN");
    }
    expect(await db.select().from(screens)).toHaveLength(0);
  });

  it("a viewer's link holding write_screens passes the capability and is refused by edit, 403", async () => {
    const owner = await nathaniel();
    const viewer = await insertTestUser({ name: "Camille" });
    await addTestMember(owner.org.id, viewer.id, "viewer");
    const link = await insertTestAgentLink(viewer.id, owner.org.id, {
      projects: [owner.projectId],
      capabilities: ["write_screens"],
    });
    const answer = await putScreen(link.secret, owner.boardId, "home.html", screenHtml("x"));
    expect(answer.status).toBe(403);
    expectFail(answer.json, "FORBIDDEN");
    expect(await db.select().from(screens)).toHaveLength(0);
  });

  it("a link without write_screens is refused 403 AGENT_CAPABILITY_MISSING, before any access is read", async () => {
    const w = await nathaniel();
    const link = await insertTestAgentLink(w.user.id, w.org.id, {
      projects: [w.projectId],
      capabilities: ["comment"],
    });
    const answer = await putScreen(link.secret, w.boardId, "home.html", screenHtml("x"));
    expect(answer.status).toBe(403);
    expectFail(answer.json, "AGENT_CAPABILITY_MISSING");
  });
});

describe("AGT-10: a board's link and its project (§2.5)", () => {
  it("AGT-10: a board's link reads its project's sheet and writes none, nor an asset: 404", async () => {
    const w = await nathaniel();
    const link = await insertTestAgentLink(w.user.id, w.org.id, { boards: [w.boardId] });
    expect(
      (await GET(app, `/api/v1/projects/${w.projectId}/variables`, withAgent(link.secret))).status,
    ).toBe(200);
    const sheet = await PUT(
      app,
      `/api/v1/projects/${w.projectId}/variables`,
      { css: ":root{}" },
      keyed(link.secret),
    );
    expect(sheet.status).toBe(404);
    expectFail(sheet.json, "PROJECT_NOT_FOUND");
    const asset = await PUT(
      app,
      `/api/v1/projects/${w.projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      keyed(link.secret),
    );
    expect(asset.status).toBe(404);
    // Its board is written as any in its scope.
    expect((await putScreen(link.secret, w.boardId, "home.html", screenHtml("x"))).status).toBe(
      200,
    );
  });

  it("AGT-10: a link scoped to another board reads neither this board's outline nor its project's sheet", async () => {
    const w = await nathaniel();
    const [other] = await db
      .insert(boards)
      .values({ organizationId: w.org.id, projectId: w.projectId, name: "Site" })
      .returning({ id: boards.id });
    await db
      .insert(boardPages)
      .values({ organizationId: w.org.id, boardId: other?.id ?? "", name: "Page 1", position: 0 });
    const dovetail = await maquettesOf(w.org.id);
    const link = await insertTestAgentLink(w.user.id, w.org.id, { boards: [dovetail.boardId] });
    const outline = await GET(app, `/api/v1/boards/${w.boardId}/outline`, withAgent(link.secret));
    expect(outline.status).toBe(404);
    expectFail(outline.json, "BOARD_NOT_FOUND");
    const sheet = await GET(
      app,
      `/api/v1/projects/${w.projectId}/variables`,
      withAgent(link.secret),
    );
    expect(sheet.status).toBe(404);
    expectFail(sheet.json, "PROJECT_NOT_FOUND");
  });
});

describe("an agent's Idempotency-Key is its link's alone (§3)", () => {
  it("an agent's PUT with a key answers 200; its person's identical request with that key is not replayed to them", async () => {
    const w = await nathaniel();
    const key = crypto.randomUUID();
    const html = screenHtml("Accueil");
    const agent = await putScreen(w.link.secret, w.boardId, "home.html", html, key);
    expect(agent.status).toBe(200);
    const person = await PUT(
      app,
      `/api/v1/boards/${w.boardId}/screens/home.html`,
      { html },
      withAuth({ headers: { "idempotency-key": key } }),
    );
    expect(person.status).toBe(403);
    // The link's own resend replays its answer.
    const again = await putScreen(w.link.secret, w.boardId, "home.html", html, key);
    expect(again.status).toBe(200);
    expect(again.json.data.id).toBe(agent.json.data.id);
  });

  it("the reverse: a person's refused key leaves the link's write with the same key to run", async () => {
    const w = await nathaniel();
    const key = crypto.randomUUID();
    const html = screenHtml("Accueil");
    const person = await PUT(
      app,
      `/api/v1/boards/${w.boardId}/screens/home.html`,
      { html },
      withAuth({ headers: { "idempotency-key": key } }),
    );
    expect(person.status).toBe(403);
    const agent = await putScreen(w.link.secret, w.boardId, "home.html", html, key);
    expect(agent.status).toBe(200);
    expect(await db.select().from(screens)).toHaveLength(1);
  });

  it("two links of one person never share a key", async () => {
    const w = await nathaniel();
    const other = await insertTestAgentLink(w.user.id, w.org.id, { projects: [w.projectId] });
    const key = crypto.randomUUID();
    const first = await putScreen(w.link.secret, w.boardId, "home.html", screenHtml("A"), key);
    const second = await putScreen(other.secret, w.boardId, "home.html", screenHtml("B"), key);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.json.data.sha256).not.toBe(first.json.data.sha256);
  });
});

describe("a link's budget on the folder's writes (§4)", () => {
  it("each write spends one of the link's bucket and one of its organization's; a read spends none", async () => {
    const w = await nathaniel();
    const link = `agent-link:${w.link.id}`;
    const organization = `agent-organization:${w.org.id}`;
    // Refilled later than now, so the database's clock adds nothing while the writes run.
    await db.insert(throttleBucket).values([
      { key: link, tokens: 5, refilledAt: sql`now() + interval '1 hour'` },
      { key: organization, tokens: 7, refilledAt: sql`now() + interval '1 hour'` },
    ]);
    await putScreen(w.link.secret, w.boardId, "home.html", screenHtml("A"));
    await putScreen(w.link.secret, w.boardId, "signup.html", screenHtml("B"));
    await GET(app, `/api/v1/boards/${w.boardId}/outline`, withAgent(w.link.secret));
    const tokens = async (key: string) =>
      (await db.select().from(throttleBucket).where(eq(throttleBucket.key, key)))[0]?.tokens;
    expect([await tokens(link), await tokens(organization)]).toEqual([3, 5]);
  });

  it("the bucket's statement failing on a lock answers 503 with Retry-After, and writes nothing", async () => {
    const w = await nathaniel();
    await whileBucketsRefuse("lock_not_available", async () => {
      const answer = await putScreen(w.link.secret, w.boardId, "home.html", screenHtml("A"));
      expect(answer.status).toBe(503);
      expectError(answer.json, "SERVICE_UNAVAILABLE");
      expect(Number(answer.raw.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    });
    expect(await db.select().from(screens)).toHaveLength(0);
  });

  it("the bucket's statement failing otherwise answers 500 and writes nothing: never a write unspent", async () => {
    const w = await nathaniel();
    await whileBucketsRefuse("raise_exception", async () => {
      const answer = await putScreen(w.link.secret, w.boardId, "home.html", screenHtml("A"));
      expect(answer.status).toBe(500);
    });
    expect(await db.select().from(screens)).toHaveLength(0);
  });
});

/** Every statement on the buckets fails with `errcode` while `work` runs. */
async function whileBucketsRefuse(errcode: string, work: () => Promise<void>): Promise<void> {
  await db.execute(
    sql.raw(`CREATE FUNCTION refuse_bucket() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'bucket unavailable' USING ERRCODE = '${errcode}'; END $$`),
  );
  await db.execute(sql`
    CREATE TRIGGER refuse_bucket BEFORE INSERT OR UPDATE ON throttle_bucket
      FOR EACH ROW EXECUTE FUNCTION refuse_bucket()
  `);
  try {
    await work();
  } finally {
    await db.execute(sql`DROP TRIGGER refuse_bucket ON throttle_bucket`);
    await db.execute(sql`DROP FUNCTION refuse_bucket()`);
  }
}

describe("a bearer records nothing of a person's use", () => {
  it("no day of activity is recorded for a bearer's calls", async () => {
    const { user, org } = await signInMember("owner");
    clearTestUser();
    const made = await maquettesOf(org.id);
    const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
    expect((await putScreen(link.secret, made.boardId, "home.html", screenHtml("A"))).status).toBe(
      200,
    );
    expect((await GET(app, `/api/v1/boards/${made.boardId}`, withAgent(link.secret))).status).toBe(
      200,
    );
    expect(
      await db.select().from(statsActivityDays).where(eq(statsActivityDays.personId, user.id)),
    ).toEqual([]);
  });
});

describe("addresses handed out before a revoke (§7, accepted)", () => {
  it("an address given before the revoke stays readable until it expires, then is refused; it writes nothing", async () => {
    const w = await nathaniel();
    const written = await putScreen(w.link.secret, w.boardId, "home.html", screenHtml("Accueil"));
    const url = written.json.data.url;
    await db.update(agentLinks).set({ revokedAt: new Date() }).where(eq(agentLinks.id, w.link.id));
    expect(
      (await GET(app, `/api/v1/boards/${w.boardId}/outline`, withAgent(w.link.secret))).status,
    ).toBe(401);
    // Still read: the address signs the board, not the link.
    expect((await serveScreensFile(url))?.status).toBe(200);
    const token = new URL(url).pathname.split("/")[2] ?? "";
    const address = readBoardToken(token);
    expect(address).not.toBeNull();
    // Past its expiry, refused.
    expect(readBoardToken(token, ((address?.expires ?? 0) + 1) * 1000)).toBeNull();
    // An address is a read: the origin takes no write.
    const deleted = await DELETE(
      app,
      `/api/v1/screens/${written.json.data.id}`,
      withAgent(w.link.secret),
    );
    expect(deleted.status).toBe(401);
  });
});

describe("the folder hears its board's files change, in its room (§6.9)", () => {
  const isChanged = (e: { type: string }) => e.type === "changed";
  beforeEach(() => setLiveTimings({ heartbeatMs: 150 }));
  afterEach(() => setLiveTimings());
  /** Joined, then a heartbeat: the room listens on its board by then. */
  const listening = (room: Heard<LiveEvent>) => room.until((e) => e.type === "heartbeat");

  it("a bearer's room hears a screen written, with its path and hash, and deleted by the person, its hash null", async () => {
    const w = await nathaniel();
    const room = await openAgentRoom(app, w.link.secret, w.boardId);
    try {
      await listening(room);
      const other = await insertTestAgentLink(w.user.id, w.org.id, { projects: [w.projectId] });
      const written = await putScreen(other.secret, w.boardId, "home.html", screenHtml("A"));
      expect((await room.until(isChanged)).at(-1)).toEqual({
        type: "changed",
        subject: "screen",
        path: "home.html",
        sha256: written.json.data.sha256,
        // BRD-74: what an agent wrote, for the board that shows it; a new screen is its whole page.
        written: { screenId: written.json.data.id, sha256: written.json.data.sha256, at: null },
      });
      const deleted = await DELETE(
        app,
        `/api/v1/screens/${written.json.data.id}`,
        withAuth({ headers: { "sec-fetch-site": "same-origin" } }),
      );
      expect(deleted.status).toBe(204);
      expect((await room.until(isChanged)).at(-1)).toEqual({
        type: "changed",
        subject: "screen",
        path: "home.html",
        sha256: null,
      });
    } finally {
      await room.close();
    }
  });

  it("a part, the sheet and an asset written are heard by their folder's path", async () => {
    const w = await nathaniel();
    const room = await openAgentRoom(app, w.link.secret, w.boardId);
    try {
      await listening(room);
      const part = await PUT<Answer<{ sha256: string }>>(
        app,
        `/api/v1/boards/${w.boardId}/parts/nav.html`,
        { html: "<nav/>" },
        keyed(w.link.secret),
      );
      expect((await room.until(isChanged)).at(-1)).toEqual({
        type: "changed",
        subject: "part",
        path: "parts/nav.html",
        sha256: part.json.data.sha256,
      });
      const sheet = await PUT<Answer<{ sha256: string }>>(
        app,
        `/api/v1/projects/${w.projectId}/variables`,
        { css: ":root{}" },
        keyed(w.link.secret),
      );
      expect((await room.until(isChanged)).at(-1)).toEqual({
        type: "changed",
        subject: "variables",
        path: "variables.css",
        sha256: sheet.json.data.sha256,
      });
      const asset = await PUT<Answer<{ sha256: string }>>(
        app,
        `/api/v1/projects/${w.projectId}/assets/logo.png`,
        { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
        keyed(w.link.secret),
      );
      expect((await room.until(isChanged)).at(-1)).toEqual({
        type: "changed",
        subject: "asset",
        path: "assets/logo.png",
        sha256: asset.json.data.sha256,
      });
    } finally {
      await room.close();
    }
  });

  it("a zone deleted takes its screens out of the folder, its hash null, and its restore brings them back", async () => {
    const w = await nathaniel();
    const zoneId = await insertTestZone(w.org.id, w.pageId);
    const home = await PUT<Answer<Screen>>(
      app,
      `/api/v1/boards/${w.boardId}/screens/home.html`,
      { html: screenHtml("Accueil"), parentId: zoneId },
      keyed(w.link.secret),
    );
    const room = await openAgentRoom(app, w.link.secret, w.boardId);
    try {
      await listening(room);
      const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });
      expect((await DELETE(app, `/api/v1/nodes/${zoneId}`, removed)).status).toBe(204);
      expect((await room.until(isChanged)).at(-1)).toEqual({
        type: "changed",
        subject: "screen",
        path: "home.html",
        sha256: null,
      });
      const [entry] = await db
        .select()
        .from(archiveEntries)
        .where(eq(archiveEntries.subjectId, zoneId));
      await POST(app, `/api/v1/archives/${entry?.id}/restore`, undefined, withAuth());
      expect((await room.until(isChanged)).at(-1)).toEqual({
        type: "changed",
        subject: "screen",
        path: "home.html",
        sha256: home.json.data.sha256,
      });
    } finally {
      await room.close();
    }
  });

  it("a link scoped to another board hears nothing of this board's screens, and its project's sheet", async () => {
    const w = await nathaniel();
    const [site] = await db
      .insert(boards)
      .values({ organizationId: w.org.id, projectId: w.projectId, name: "Site" })
      .returning({ id: boards.id });
    const siteId = site?.id ?? "";
    await db
      .insert(boardPages)
      .values({ organizationId: w.org.id, boardId: siteId, name: "Page 1", position: 0 });
    const narrow = await insertTestAgentLink(w.user.id, w.org.id, { boards: [siteId] });
    const room = await openAgentRoom(app, narrow.secret, siteId);
    try {
      await listening(room);
      await putScreen(w.link.secret, w.boardId, "home.html", screenHtml("A"));
      // The sheet is read by a board's link (§2.5): it is heard in every board's room of the project.
      await PUT(
        app,
        `/api/v1/projects/${w.projectId}/variables`,
        { css: ":root{}" },
        keyed(w.link.secret),
      );
      await putScreen(w.link.secret, siteId, "site.html", screenHtml("Site"));
      const heard = (
        await room.until((e) => e.type === "changed" && e.path === "site.html")
      ).filter(isChanged);
      expect(heard.map((e) => (e as { path: string }).path)).toEqual([
        "variables.css",
        "site.html",
      ]);
    } finally {
      await room.close();
    }
  });
});
