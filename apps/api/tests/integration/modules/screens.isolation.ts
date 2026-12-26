import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { and, count, eq, like } from "drizzle-orm";
import {
  boardFiles,
  boardPreviews,
  boards,
  screenAssets,
  screenExports,
  screenParts,
  screens,
  variablesSheets,
} from "../../../src/db/schema";
import { grantAccess } from "../../../src/db/tenant";
import { takeBackSeal, videoUploadToken } from "../../../src/modules/screens/addresses";
import { storage } from "../../../src/modules/storage";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { insertTestZone } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { DELETE, GET, PATCH, POST, PUT, withAuth } from "../../helpers/request";
import {
  base64,
  maquettesOf,
  ONE_PIXEL_PNG,
  screenHtml,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface ScreensWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  projectId: string;
  boardId: string;
  pageId: string;
  screenId: string;
  sectionId: string;
  exportId: string;
}

const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });
const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });
const one = async <T>(rows: Promise<T[]>) => (await rows)[0] ?? null;

/** An MP4 as small as one part takes, its `ftyp` box first. */
function smallVideo(size = 2000): Uint8Array {
  const bytes = new Uint8Array(size).map((_, at) => (at * 13 + 5) % 251);
  bytes.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")], 0);
  return bytes;
}

const sha256Of = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

/** A's videos on the board. */
const videosOf = async (boardId: string) =>
  (
    await one(
      db
        .select({ count: count() })
        .from(boardFiles)
        .where(and(eq(boardFiles.boardId, boardId), like(boardFiles.mediaType, "video/%"))),
    )
  )?.count;

/** A video of two parts begun in A's store, its first part sent: what names it, and its last part. */
async function begunVideo(world: ScreensWorld): Promise<{ token: string; rest: Uint8Array }> {
  const video = smallVideo(SCREEN_LIMITS.videoPartBytes + 1000);
  const grant = grantAccess(world.orgA.id, "job-payload");
  const started = await storage.startParts(grant, "screens.board-file", {
    bytes: video.byteLength,
    mediaType: "video/mp4",
    sha256: sha256Of(video),
  });
  await storage.sendPart(
    grant,
    started.key,
    started.upload,
    1,
    video.subarray(0, SCREEN_LIMITS.videoPartBytes),
  );
  return {
    token: videoUploadToken(
      {
        organizationId: world.orgA.id,
        boardId: world.boardId,
        key: started.key,
        upload: started.upload,
        size: video.byteLength,
      },
      600,
    ),
    rest: video.subarray(SCREEN_LIMITS.videoPartBytes),
  };
}

/** A's Pomelo, its board with a screen `home.html` in a zone, its part `nav.html`, an export of Alice's. */
export const screensIsolation: IsolationSuite<ScreensWorld> = {
  module: "screens",
  async reset() {
    await resetDb();
    clearTestUser();
    startScreensStore();
  },
  async arrange() {
    const world = await twoOrganizations();
    const organizationId = world.orgA.id;
    const { projectId, boardId, pageId } = await maquettesOf(organizationId);
    const grant = grantAccess(organizationId, "job-payload");
    const file = await storage.store(grant, "screens.file", {
      bytes: new TextEncoder().encode(screenHtml("Accueil")),
      mediaType: "text/html",
    });
    const sectionId = await insertTestZone(organizationId, pageId);
    const [screen] = await db
      .insert(screens)
      .values({
        organizationId,
        boardId,
        pageId,
        parentNodeId: sectionId,
        title: "Accueil",
        path: "home.html",
        fileKey: file.key,
        fileSha256: file.sha256,
        sizeBytes: file.bytes,
        x: 0,
        y: 0,
        w: 390,
        h: 844,
      })
      .returning({ id: screens.id });
    await db.insert(screenParts).values({
      organizationId,
      boardId,
      path: "parts/nav.html",
      fileKey: file.key,
      fileSha256: file.sha256,
      sizeBytes: file.bytes,
    });
    const image = await storage.store(grant, "screens.image", {
      bytes: ONE_PIXEL_PNG,
      mediaType: "image/png",
    });
    await db.insert(boardPreviews).values({ organizationId, boardId, imageKey: image.key });
    const [made] = await db
      .insert(screenExports)
      .values({
        organizationId,
        boardId,
        requestedBy: world.alice.id,
        kind: "archive",
        request: { kind: "archive" },
      })
      .returning({ id: screenExports.id });
    return {
      ...world,
      projectId,
      boardId,
      pageId,
      sectionId,
      screenId: screen?.id ?? "",
      exportId: made?.id ?? "",
    };
  },
  cases: [
    {
      operation: "PUT /api/v1/boards/{id}/screens/{path}",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        return PUT(
          app,
          `/api/v1/boards/${world.boardId}/screens/home.html`,
          { html: screenHtml("Accueil v2") },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (await one(db.select().from(screens).where(eq(screens.id, world.screenId))))?.revision,
      audits: "screen.written",
    },
    {
      operation: "POST /api/v1/boards/{id}/screens/{path}/edits",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        const [row] = await db.select().from(screens).where(eq(screens.id, world.screenId));
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/screens/home.html/edits`,
          { sha256: row?.fileSha256, edits: [{ kind: "text", at: 5, text: "Bonjour" }] },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (await one(db.select().from(screens).where(eq(screens.id, world.screenId))))?.revision,
      audits: "screen.written",
    },
    {
      operation: "POST /api/v1/boards/{id}/screens/{path}/edits/undo",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        const [row] = await db.select().from(screens).where(eq(screens.id, world.screenId));
        const undo = { sha256: row?.fileSha256 ?? "", start: 0, end: 0, text: "<!--was-->" };
        const screen = { boardId: world.boardId, path: "home.html" };
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/screens/home.html/edits/undo`,
          { ...undo, seal: takeBackSeal(screen, undo) },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (await one(db.select().from(screens).where(eq(screens.id, world.screenId))))?.revision,
      audits: "screen.written",
    },
    {
      operation: "GET /api/v1/boards/{id}/screens/{path}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/screens/home.html`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/screens/{path}/tree",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/screens/home.html/tree`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/screens/{path}/image",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/screens/home.html/image`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/screens/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/screens/${world.screenId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "SCREEN_NOT_FOUND" } },
    },
    {
      operation: "PATCH /api/v1/screens/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return PATCH(
          app,
          `/api/v1/screens/${world.screenId}`,
          { title: "Autre" },
          withAuth({ headers: { "if-match": '"1"' } }),
        );
      },
      expect: { refuses: { status: 404, code: "SCREEN_NOT_FOUND" } },
      state: async (world) =>
        (await one(db.select().from(screens).where(eq(screens.id, world.screenId))))?.title,
      audits: "screen.renamed",
    },
    {
      operation: "DELETE /api/v1/screens/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/screens/${world.screenId}`, removed);
      },
      expect: { refuses: { status: 404, code: "SCREEN_NOT_FOUND" } },
      state: async (world) =>
        (await one(db.select().from(screens).where(eq(screens.id, world.screenId))))?.archivedAt ??
        null,
      audits: "screen.archived",
    },
    {
      operation: "PUT /api/v1/boards/{id}/parts/{name}",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        const part = await one(
          db.select().from(screenParts).where(eq(screenParts.boardId, world.boardId)),
        );
        return PUT(
          app,
          `/api/v1/boards/${world.boardId}/parts/nav.html`,
          // The world's part is no link's: written over with the file it was read with.
          { html: "<nav>Menu</nav>", base: part?.fileSha256 },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (await one(db.select().from(screenParts).where(eq(screenParts.boardId, world.boardId))))
          ?.revision,
      audits: "part.written",
    },
    {
      operation: "GET /api/v1/boards/{id}/parts/{name}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/parts/nav.html`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/outline",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/outline`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/lines",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/lines?q=html`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/packages",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(
          app,
          `/api/v1/boards/${world.boardId}/packages?screens=${world.screenId}`,
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/package-index",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/package-index`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/package-files",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(
          app,
          `/api/v1/boards/${world.boardId}/package-files?paths=variables.css`,
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/projects/{id}/variables",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/projects/${world.projectId}/variables`, withAuth());
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      boardScopeReads: true,
    },
    {
      operation: "GET /api/v1/boards/{id}/sections/{sectionId}/image",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(
          app,
          `/api/v1/boards/${world.boardId}/sections/${world.sectionId}/image`,
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "PUT /api/v1/projects/{id}/variables",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        return PUT(
          app,
          `/api/v1/projects/${world.projectId}/variables`,
          { css: ":root{--brand:#f60}" },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      state: async (world) =>
        (
          await one(
            db.select().from(variablesSheets).where(eq(variablesSheets.projectId, world.projectId)),
          )
        )?.fileSha256 ?? null,
      audits: "variables.written",
    },
    {
      operation: "GET /api/v1/projects/{id}/upload-address",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        return GET(
          app,
          `/api/v1/projects/${world.projectId}/upload-address?name=logo.png&mediaType=image/png&size=68`,
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/upload-batch",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        return GET(app, `/api/v1/boards/${world.boardId}/upload-batch`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "PUT /api/v1/projects/{id}/assets/{name}",
      async send(world, sender) {
        await signInSender(world, sender, { through: "agent" });
        return PUT(
          app,
          `/api/v1/projects/${world.projectId}/assets/logo.png`,
          { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "PROJECT_NOT_FOUND" } },
      state: async (world) =>
        (
          await one(
            db
              .select({ count: count() })
              .from(screenAssets)
              .where(eq(screenAssets.projectId, world.projectId)),
          )
        )?.count,
      audits: "asset.written",
    },
    {
      operation: "POST /api/v1/boards/{id}/files",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/files`,
          { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (
          await one(
            db
              .select({ count: count() })
              .from(boardFiles)
              .where(eq(boardFiles.boardId, world.boardId)),
          )
        )?.count,
      audits: "file.added",
    },
    {
      operation: "POST /api/v1/boards/{id}/videos",
      async send(world, sender) {
        await signInSender(world, sender);
        const video = smallVideo();
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/videos`,
          {
            mediaType: "video/mp4",
            size: video.byteLength,
            sha256: sha256Of(video),
            data: base64(video),
          },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: (world) => videosOf(world.boardId),
      audits: "file.added",
    },
    {
      operation: "PUT /api/v1/boards/{id}/videos",
      async send(world, sender) {
        // Begun in A's store, its last part sent by the sender.
        const upload = await begunVideo(world);
        await signInSender(world, sender);
        return PUT(
          app,
          `/api/v1/boards/${world.boardId}/videos`,
          { upload: upload.token, part: 2, data: base64(upload.rest) },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: (world) => videosOf(world.boardId),
      audits: "file.added",
    },
    {
      operation: "GET /api/v1/boards/{id}/room",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/room`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/preview",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/preview`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "PUT /api/v1/boards/{id}/preview",
      async send(world, sender) {
        await signInSender(world, sender);
        return PUT(
          app,
          `/api/v1/boards/${world.boardId}/preview`,
          { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (
          await one(
            db
              .select({ capturedAt: boardPreviews.capturedAt })
              .from(boardPreviews)
              .where(eq(boardPreviews.boardId, world.boardId)),
          )
        )?.capturedAt?.getTime() ?? null,
      audits: "preview.captured",
    },
    {
      operation: "GET /api/v1/boards/{id}/copy-destinations",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/copy-destinations`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/copies",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/copies`,
          { projectId: world.projectId, name: "Maquettes app (copie)" },
          key(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      // By its name: the agent pass makes a board of its own in the project, to scope a link to.
      state: async () =>
        (
          await one(
            db
              .select({ count: count() })
              .from(boards)
              .where(eq(boards.name, "Maquettes app (copie)")),
          )
        )?.count,
      audits: "board.copied",
    },
    {
      operation: "POST /api/v1/boards/{id}/exports",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/exports`,
          { kind: "archive" },
          withAuth(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async (world) =>
        (
          await one(
            db
              .select({ count: count() })
              .from(screenExports)
              .where(eq(screenExports.boardId, world.boardId)),
          )
        )?.count,
      audits: "export.requested",
    },
    {
      operation: "GET /api/v1/exports/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/exports/${world.exportId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "EXPORT_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/organization/bounds",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/organization/bounds", withAuth());
      },
      expect: {
        hides: {
          shows: (json) => ((json as { data?: { screens?: number } }).data?.screens ?? 0) > 0,
        },
      },
    },
  ],
};
