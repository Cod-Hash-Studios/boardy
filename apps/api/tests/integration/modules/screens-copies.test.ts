import { beforeEach, describe, expect, it } from "bun:test";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import type { BoardCopyDTO, CopyDestinationDTO } from "@app/types/modules/screens/dto";
import { SCREENS_JOBS } from "@app/types/modules/screens/jobs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq, inArray, like, sql } from "drizzle-orm";
import { rawRows } from "../../../src/db/returning";
import {
  auditLog,
  boards,
  projects,
  screenAssets,
  screens,
  variablesSheets,
} from "../../../src/db/schema";
import { grantAccess } from "../../../src/db/tenant";
import { JOBS_SCHEMA } from "../../../src/integrations/pg-boss";
import { drawScreenImageJob } from "../../../src/modules/screens/jobs";
import { storeFile } from "../../../src/modules/screens/service/common";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestOrganization,
} from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { GET, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import {
  base64,
  fillScreens,
  maquettesOf,
  ONE_PIXEL_PNG,
  screenHtml,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** BRD-47: a board copied whole, to a project of its organization or of another of the person's. */
const app = createTestApp();
const store = startScreensStore();

// A screen's write and a copy enqueue their drawings: the queue they are sent to.
sendsJobs(SCREENS_JOBS);

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  store.reset();
  startScreensStore();
});

type Answer<T> = { data: T };
const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });
let agentSecret = "";
const agentKey = () =>
  withAgent(agentSecret, { headers: { "idempotency-key": crypto.randomUUID() } });

const ZONE = "11111111-1111-4111-8111-111111111111";
const HELD = { group: ["g1"], locked: true, layer: 2 };
const ARROW = "22222222-2222-4222-8222-222222222222";

/** An owner on Pomelo's board: a zone, a screen in it, an arrow from the zone to the screen. */
async function drawn() {
  const { user, org } = await signInMember("owner");
  const world = await maquettesOf(org.id);
  agentSecret = (await insertTestAgentLink(user.id, org.id, { projects: [world.projectId] }))
    .secret;
  await POST(
    app,
    `/api/v1/pages/${world.pageId}/changes`,
    {
      changes: [
        { op: "create", id: ZONE, kind: "zone", name: "Accueil", x: 0, y: 0, w: 900, h: 1200 },
      ],
    },
    key(),
  );
  const home = await PUT<Answer<{ id: string }>>(
    app,
    `/api/v1/boards/${world.boardId}/screens/home.html`,
    { html: screenHtml("Accueil"), title: "Accueil", parentId: ZONE, x: 40, y: 120 },
    agentKey(),
  );
  const screenId = home.json.data.id;
  await POST(
    app,
    `/api/v1/pages/${world.pageId}/changes`,
    {
      changes: [
        {
          op: "create",
          id: ARROW,
          kind: "object",
          parentId: ZONE,
          x: 0,
          y: 0,
          w: 100,
          h: 20,
          object: {
            kind: "arrow",
            points: [
              { x: 0, y: 0 },
              { x: 100, y: 20 },
            ],
            fromId: ZONE,
            toId: screenId,
          },
        },
        { op: "hold", id: ZONE, ...HELD },
        { op: "holdScreen", id: screenId, ...HELD },
      ],
    },
    key(),
  );
  return { user, org, ...world, screenId };
}

async function otherProject(organizationId: string, name = "Dovetail"): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({ organizationId, name, logoColor: "#3b82f6" })
    .returning({ id: projects.id });
  if (!row) throw new Error("no project");
  return row.id;
}

describe("a board copied", () => {
  it("is written whole in another project of its organization: its pages, its zone, its screen and its file, an arrow naming the copies of what it joined", async () => {
    const { org, boardId, screenId } = await drawn();
    const projectId = await otherProject(org.id);
    const made = await POST<Answer<BoardCopyDTO>>(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { projectId, name: "Maquettes app (copie)" },
      key(),
    );
    expect(made.status).toBe(201);
    expectSuccess(made.json);
    const copy = made.json.data;
    expect(copy).toMatchObject({
      organizationId: org.id,
      projectId,
      name: "Maquettes app (copie)",
      pages: 2,
      screens: 1,
    });
    expect(copy.id).not.toBe(boardId);
    expect(made.raw.headers.get("location")).toBe(`/api/v1/boards/${copy.id}`);

    const read = (await GET<Answer<BoardDTO>>(app, `/api/v1/boards/${copy.id}`, withAuth())).json
      .data;
    expect(read.pages.map((page) => page.name)).toEqual(["Page 1", "Page 2"]);
    const zone = read.page.nodes.find((node) => node.kind === "zone");
    const arrow = read.page.nodes.find((node) => node.object?.kind === "arrow");
    const screen = read.page.screens[0];
    expect(zone).toMatchObject({ name: "Accueil", x: 0, y: 0, w: 900, h: 1200 });
    // Under ids of its own, each still naming the other.
    expect([zone?.id, screen?.id]).not.toContain(ZONE);
    expect(screen?.id).not.toBe(screenId);
    expect(screen).toMatchObject({ title: "Accueil", path: "home.html", parentId: zone?.id });
    expect(arrow?.object).toMatchObject({ kind: "arrow", fromId: zone?.id, toId: screen?.id });

    // The arrow in the zone's copy, and each thing with its groups, its lock and its layer.
    expect(arrow?.parentId).toBe(zone?.id ?? "");
    expect([zone, screen]).toEqual([expect.objectContaining(HELD), expect.objectContaining(HELD)]);

    // Its file is its own: the same words, another object of the store.
    const [mine, theirs] = await Promise.all(
      [boardId, copy.id].map(
        async (id) =>
          (
            await db
              .select({ fileKey: screens.fileKey, sha: screens.fileSha256 })
              .from(screens)
              .where(eq(screens.boardId, id))
          )[0],
      ),
    );
    expect(theirs?.sha).toBe(mine?.sha ?? "");
    expect(theirs?.fileKey).not.toBe(mine?.fileKey ?? "");
    const file = await GET<Answer<{ html: string }>>(
      app,
      `/api/v1/boards/${copy.id}/screens/home.html`,
      withAuth(),
    );
    expect(file.json.data.html).toContain("Accueil");

    // The original is as it was, and the copy is told in the log.
    const before = (await GET<Answer<BoardDTO>>(app, `/api/v1/boards/${boardId}`, withAuth())).json
      .data;
    expect(before.page.screens.map((one) => one.id)).toEqual([screenId]);
    const told = await db
      .select({ metadata: auditLog.metadata })
      .from(auditLog)
      .where(like(auditLog.action, "board.copied%"));
    expect(told.map((entry) => entry.metadata)).toEqual([
      { name: "Maquettes app (copie)", from: "Maquettes app", screens: 1 },
    ]);
  });

  it("BRD-52: an image placed on it keeps its groups, its lock, its layer and its angle, its file its own", async () => {
    const { org, boardId, pageId } = await drawn();
    const sent = await POST<Answer<{ fileKey: string }>>(
      app,
      `/api/v1/boards/${boardId}/files`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      key(),
    );
    const { fileKey } = sent.json.data;
    const held = { group: ["g1"], locked: true, layer: 2, angle: 30 };
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          {
            op: "create",
            id: crypto.randomUUID(),
            kind: "object",
            object: { kind: "image", fileKey, ...held },
            x: 0,
            y: 0,
            w: 100,
            h: 100,
          },
        ],
      },
      key(),
    );
    const made = await POST<Answer<BoardCopyDTO>>(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { projectId: await otherProject(org.id), name: "Copie" },
      key(),
    );
    const read = await GET<Answer<BoardDTO>>(
      app,
      `/api/v1/boards/${made.json.data.id}`,
      withAuth(),
    );
    const object = read.json.data.page.nodes.find((node) => node.object?.kind === "image")?.object;
    expect(object).toMatchObject({ kind: "image", ...held });
    expect(object).not.toMatchObject({ fileKey });
  });

  it("brings to another project the images its screens name alone, each file copied by the store and none read", async () => {
    const { org, boardId, projectId } = await drawn();
    const image = { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) };
    for (const name of ["logo.png", "other-board.png"])
      await PUT(app, `/api/v1/projects/${projectId}/assets/${name}`, image, agentKey());
    const written = await PUT(
      app,
      `/api/v1/boards/${boardId}/screens/logo.html`,
      { html: screenHtml("Logo", '<img src="assets/logo.png">'), title: "Logo" },
      agentKey(),
    );
    expect(written.status).toBe(200);
    const there = await otherProject(org.id);
    const before = store.requests.length;
    const made = await POST(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { projectId: there, name: "Copie" },
      key(),
    );
    expect(made.status).toBe(201);
    const brought = await db
      .select({ name: screenAssets.name, fileKey: screenAssets.fileKey })
      .from(screenAssets)
      .where(eq(screenAssets.projectId, there));
    expect(brought.map((asset) => asset.name)).toEqual(["logo.png"]);
    expect(store.objects.get(brought[0]?.fileKey ?? "")?.bytes).toEqual(ONE_PIXEL_PNG);
    expect(store.requests.slice(before).filter((one) => one.method === "GET")).toEqual([]);
  });

  /** The board's screen drawn as it stands: its images and its clip in the store, no drawing waiting. */
  async function pictured(organizationId: string, screenId: string) {
    const grant = grantAccess(organizationId, "member");
    const image = async () =>
      (await storeFile(grant, "screens.image", ONE_PIXEL_PNG, "image/png")).key;
    const at = new Date("2026-12-24T01:00:00.000Z");
    await db
      .update(screens)
      .set({
        imageKey: await image(),
        imageLargeKey: await image(),
        imageThumbKey: await image(),
        imageSharpKey: await image(),
        imageSharpAt: at,
        imageDrawnAt: at,
        imageWebpAt: null,
        clipAt: at,
        imageRevision: sql`${screens.contentRevision}`,
        imageW: sql`${screens.w}`,
        imageH: sql`${screens.h}`,
      })
      .where(eq(screens.id, screenId));
    await db.execute(sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job`);
  }
  /** How many of its screens wait for a drawing. */
  const waiting = async () =>
    rawRows(
      await db.execute(
        sql`select id from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
      ),
    ).length;
  const screenOf = async (boardId: string) =>
    (await db.select().from(screens).where(eq(screens.boardId, boardId)))[0];

  it("is seen from afar at once, in another organization too: each image copied by the store, none drawn again", async () => {
    const { user, org, boardId, screenId } = await drawn();
    await pictured(org.id, screenId);
    const elsewhere = await insertTestOrganization(user.id, "editor");
    const made = await POST<Answer<BoardCopyDTO>>(
      app,
      `/api/v1/boards/${boardId}/copies`,
      {
        organizationId: elsewhere.id,
        projectId: await otherProject(elsewhere.id),
        name: "Copie",
      },
      key(),
    );
    expect(made.status).toBe(201);
    const mine = await screenOf(boardId);
    const theirs = await screenOf(made.json.data.id);
    expect(theirs).toMatchObject({
      contentRevision: 1,
      imageRevision: 1,
      imageW: mine?.imageW,
      imageH: mine?.imageH,
    });
    expect(theirs?.imageDrawnAt).toEqual(mine?.imageDrawnAt ?? null);
    expect(theirs?.imageSharpAt).toEqual(mine?.imageDrawnAt ?? null);
    expect(theirs?.clipAt).toEqual(mine?.clipAt ?? null);
    for (const size of ["imageKey", "imageLargeKey", "imageThumbKey", "imageSharpKey"] as const) {
      // An object of its own, in its organization's part of the store.
      expect(theirs?.[size]).toStartWith(`${elsewhere.id}/screens.image/`);
      expect(store.objects.get(theirs?.[size] ?? "")?.bytes).toEqual(ONE_PIXEL_PNG);
    }
    expect(await waiting()).toBe(0);
  });

  it("is drawn again where a newer image is owed, and where the project loads another file by the same name", async () => {
    const { user, org, boardId, projectId, screenId } = await drawn();
    const image = { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) };
    const logoIn = async (project: string) => {
      // A project's assets are an agent's to write.
      const link = await insertTestAgentLink(user.id, org.id, { projects: [project] });
      const written = await PUT(
        app,
        `/api/v1/projects/${project}/assets/logo.png`,
        image,
        withAgent(link.secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
      );
      expect(written.status).toBe(200);
    };
    await logoIn(projectId);
    await PUT(
      app,
      `/api/v1/boards/${boardId}/screens/home.html`,
      { html: screenHtml("Accueil", '<img src="assets/logo.png">') },
      agentKey(),
    );
    await pictured(org.id, screenId);
    const copiedTo = async (to: string) => {
      const made = await POST<Answer<BoardCopyDTO>>(
        app,
        `/api/v1/boards/${boardId}/copies`,
        { projectId: to, name: "Copie" },
        key(),
      );
      expect(made.status).toBe(201);
      return screenOf(made.json.data.id);
    };
    // A project that holds a logo of its own: the image would show the wrong one.
    const theirs = await otherProject(org.id);
    await logoIn(theirs);
    expect((await copiedTo(theirs))?.imageKey).toBeNull();
    expect(await waiting()).toBe(1);
    // The same project: its image is the copy's, until the original owes a newer one.
    expect((await copiedTo(projectId))?.imageKey).not.toBeNull();
    expect(await waiting()).toBe(1);
    await db.update(screens).set({ imageRevision: -1 }).where(eq(screens.id, screenId));
    expect((await copiedTo(projectId))?.imageKey).toBeNull();
    expect(await waiting()).toBe(2);
  });

  it("is refused past the organization's bound before the store copies a file", async () => {
    const { org, boardId, pageId, projectId } = await drawn();
    await fillScreens(org.id, boardId, pageId, 1, SCREEN_LIMITS.boundBytes / 2);
    const before = store.requests.length;
    const refused = await POST(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { projectId, name: "Copie" },
      key(),
    );
    expect(refused.status).toBe(403);
    expectFail(refused.json, "ORGANIZATION_BOUNDS_REACHED");
    expect(store.requests).toHaveLength(before);
  });

  it("goes to another organization the person belongs to, and to none they do not", async () => {
    const { user, org, boardId } = await drawn();
    const elsewhere = await insertTestOrganization(user.id, "editor");
    const projectId = await otherProject(elsewhere.id, "Maple Lane");
    const made = await POST<Answer<BoardCopyDTO>>(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { organizationId: elsewhere.id, projectId, name: "Maquettes app" },
      key(),
    );
    expect(made.status).toBe(201);
    expectSuccess(made.json);
    expect(made.json.data).toMatchObject({ organizationId: elsewhere.id, projectId, screens: 1 });
    // Written there, with its screen: read by the rows, the session being the first organization's.
    const rows = await db
      .select({ organizationId: boards.organizationId })
      .from(boards)
      .where(eq(boards.id, made.json.data.id));
    expect(rows).toEqual([{ organizationId: elsewhere.id }]);
    const copied = await db
      .select({ organizationId: screens.organizationId })
      .from(screens)
      .where(eq(screens.boardId, made.json.data.id));
    expect(copied).toEqual([{ organizationId: elsewhere.id }]);
    // The organization it left is told so in its own log, never where it went.
    const told = await db
      .select({
        organizationId: auditLog.organizationId,
        action: auditLog.action,
        targetId: auditLog.targetId,
        metadata: auditLog.metadata,
      })
      .from(auditLog)
      .where(inArray(auditLog.action, ["board.copied", "board.copied_out"]))
      .orderBy(auditLog.action);
    expect(told).toEqual([
      {
        organizationId: elsewhere.id,
        action: "board.copied",
        targetId: made.json.data.id,
        metadata: { name: "Maquettes app", from: "Maquettes app", screens: 1 },
      },
      {
        organizationId: org.id,
        action: "board.copied_out",
        targetId: boardId,
        metadata: { name: "Maquettes app" },
      },
    ]);
    // Where it may go: both organizations, the board's own first.
    const places = await GET<Answer<CopyDestinationDTO[]>>(
      app,
      `/api/v1/boards/${boardId}/copy-destinations`,
      withAuth(),
    );
    expect(places.json.data.map((place) => place.organization.id)).toEqual([org.id, elsewhere.id]);
    expect(places.json.data[1]?.projects.map((project) => project.name)).toEqual(["Maple Lane"]);

    // An organization they do not belong to answers as no project, and writes nothing.
    const stranger = await signInMember("owner");
    const theirs = await otherProject(stranger.org.id, "Ailleurs");
    await setTestUser(user, createTestSession(user.id, { activeOrganizationId: org.id }));
    const refused = await POST(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { organizationId: stranger.org.id, projectId: theirs, name: "Maquettes app" },
      key(),
    );
    expect(refused.status).toBe(404);
    expectFail(refused.json, "PROJECT_NOT_FOUND");
    expect(
      await db.select({ id: boards.id }).from(boards).where(eq(boards.projectId, theirs)),
    ).toEqual([]);
  });

  it("brings the images its screens, their parts and the sheet they load name, and no other of the project", async () => {
    const { user, boardId, projectId } = await drawn();
    for (const name of ["home", "nav", "sheet", "other", "unused"])
      expect(
        (
          await PUT(
            app,
            `/api/v1/projects/${projectId}/assets/${name}.png`,
            { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
            agentKey(),
          )
        ).status,
      ).toBe(200);
    const put = async (path: string, body: Record<string, unknown>) =>
      expect((await PUT(app, path, body, agentKey())).status).toBe(200);
    await put(`/api/v1/projects/${projectId}/variables`, {
      css: ":root{--fond:url(assets/sheet.png)}",
    });
    await put(`/api/v1/boards/${boardId}/parts/nav.html`, { html: '<img src="assets/nav.png">' });
    const at = `/api/v1/boards/${boardId}/screens/home.html`;
    await put(at, { html: screenHtml("Accueil", '<img src="assets/home.png">') });
    // Another board of the project, which names an image of its own.
    const [other] = await db
      .insert(boards)
      .values({
        organizationId: (await db.select().from(projects).where(eq(projects.id, projectId)))[0]
          ?.organizationId as string,
        projectId,
        name: "Un autre",
      })
      .returning({ id: boards.id });
    await PUT(
      app,
      `/api/v1/boards/${other?.id}/parts/autre.html`,
      { html: '<img src="assets/other.png">' },
      agentKey(),
    );
    const elsewhere = await insertTestOrganization(user.id, "editor");
    const copied = async (name: string) => {
      const to = await otherProject(elsewhere.id, name);
      const made = await POST(
        app,
        `/api/v1/boards/${boardId}/copies`,
        { organizationId: elsewhere.id, projectId: to, name },
        key(),
      );
      expect(made.status).toBe(201);
      const assets = await db.select().from(screenAssets).where(eq(screenAssets.projectId, to));
      const sheets = await db
        .select()
        .from(variablesSheets)
        .where(eq(variablesSheets.projectId, to));
      return { assets: assets.map((one) => one.name).sort(), sheets: sheets.length };
    };
    // No screen loads the sheet: neither it nor what it names is brought.
    expect(await copied("Sans la feuille")).toEqual({
      assets: ["home.png", "nav.png"],
      sheets: 0,
    });
    await put(at, {
      html: screenHtml(
        "Accueil",
        '<link rel="stylesheet" href="variables.css"><img src="assets/home.png">',
      ),
    });
    // A file written before what it loads was kept is read then.
    await db.update(screens).set({ loads: null }).where(eq(screens.boardId, boardId));
    expect(await copied("Avec la feuille")).toEqual({
      assets: ["home.png", "nav.png", "sheet.png"],
      sheets: 1,
    });
  });

  it("is refused to who may only read the project it would go to", async () => {
    const { org, boardId, projectId } = await drawn();
    const reader = await signInMember("owner");
    await addTestMember(org.id, reader.user.id, "viewer");
    await setTestUser(
      reader.user,
      createTestSession(reader.user.id, { activeOrganizationId: org.id }),
    );
    const refused = await POST(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { projectId, name: "Maquettes app (copie)" },
      key(),
    );
    expect(refused.status).toBe(403);
    expectFail(refused.json, "FORBIDDEN");
  });

  it("is an agent link's within its scope, and never to another organization", async () => {
    const { user, boardId, projectId } = await drawn();
    const made = await POST<Answer<BoardCopyDTO>>(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { projectId, name: "Maquettes app v2" },
      agentKey(),
    );
    expect(made.status).toBe(201);
    expectSuccess(made.json);
    expect(made.json.data).toMatchObject({ projectId, name: "Maquettes app v2", screens: 1 });
    const elsewhere = await insertTestOrganization(user.id, "owner");
    const theirs = await otherProject(elsewhere.id);
    const refused = await POST(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { organizationId: elsewhere.id, projectId: theirs, name: "Maquettes app" },
      agentKey(),
    );
    expect(refused.status).toBe(404);
    expectFail(refused.json, "PROJECT_NOT_FOUND");
  });
});
