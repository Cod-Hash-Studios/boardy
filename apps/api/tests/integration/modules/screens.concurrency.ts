import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq } from "drizzle-orm";
import { screens } from "../../../src/db/schema";
import { takeBackSeal } from "../../../src/modules/screens/addresses";
import { expectFail } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { DELETE, PATCH, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import {
  base64,
  fillScreens,
  maquettesOf,
  ONE_PIXEL_PNG,
  screenHtml,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `screens` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });
const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });
/** The written screens' agent: a link of the owner over Pomelo, its bearer and no cookie. */
let agentSecret = "";
const agentKey = () =>
  withAgent(agentSecret, { headers: { "idempotency-key": crypto.randomUUID() } });

/** An MP4 of `size` bytes, its `ftyp` box first. */
function smallVideo(size = 2000): Uint8Array {
  const bytes = new Uint8Array(size).map((_, at) => (at * 13 + 5) % 251);
  bytes.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")], 0);
  return bytes;
}

const sha256Of = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

/** An owner signed in, Pomelo and its board, a screen `home.html` written. */
async function written() {
  startScreensStore();
  const { user, org } = await signInMember("owner");
  const world = await maquettesOf(org.id);
  agentSecret = (await insertTestAgentLink(user.id, org.id, { projects: [world.projectId] }))
    .secret;
  const home = await PUT<{ data: { id: string } }>(
    app,
    `/api/v1/boards/${world.boardId}/screens/home.html`,
    { html: screenHtml("Accueil") },
    agentKey(),
  );
  return { ...world, organizationId: org.id, screenId: home.json.data.id };
}

export const SCREENS_CASES = {
  "PUT /api/v1/boards/{id}/screens/{path}": {
    name: "two new screens at once at the organization's last place: one written, one refused",
    run: async () => {
      const { boardId, pageId, organizationId } = await written();
      await fillScreens(organizationId, boardId, pageId, SCREEN_LIMITS.boundScreens - 2, 0);
      const answers = await Promise.all(
        ["a.html", "b.html"].map((path) =>
          PUT(
            app,
            `/api/v1/boards/${boardId}/screens/${path}`,
            { html: screenHtml(path) },
            agentKey(),
          ),
        ),
      );
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 403]);
    },
  },
  "POST /api/v1/boards/{id}/screens/{path}/edits": {
    // BRD-50: both read the same file; the one that writes second finds it changed under the lock.
    name: "two changes by hand read against the same file at once: one applied, the other refused 412",
    run: async () => {
      const { boardId, screenId } = await written();
      const [row] = await db.select().from(screens).where(eq(screens.id, screenId));
      const answers = await Promise.all(
        ["Bonjour", "Salut"].map((text) =>
          POST(
            app,
            `/api/v1/boards/${boardId}/screens/home.html/edits`,
            { sha256: row?.fileSha256, edits: [{ kind: "text", at: 5, text }] },
            agentKey(),
          ),
        ),
      );
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 412]);
    },
  },
  "POST /api/v1/boards/{id}/screens/{path}/edits/undo": {
    // BRD-59: taken back beside another's change of the same file: one of the two stands, whole.
    name: "a change taken back beside another change of its file: one applied, the other refused 412",
    run: async () => {
      const { boardId, screenId } = await written();
      const [row] = await db.select().from(screens).where(eq(screens.id, screenId));
      const undo = { sha256: row?.fileSha256 ?? "", start: 0, end: 0, text: "<!--was-->" };
      const at = `/api/v1/boards/${boardId}/screens/home.html/edits`;
      const answers = await Promise.all([
        POST(
          app,
          `${at}/undo`,
          { ...undo, seal: takeBackSeal({ boardId, path: "home.html" }, undo) },
          agentKey(),
        ),
        POST(
          app,
          at,
          { sha256: undo.sha256, edits: [{ kind: "text", at: 5, text: "Bonjour" }] },
          agentKey(),
        ),
      ]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 412]);
    },
  },
  "PATCH /api/v1/screens/{id}": {
    name: "a rename beside a write that took the revision first answers 412",
    run: async () => {
      const { screenId } = await written();
      const answer = await beside(
        (tx) => tx`update screen set revision = revision + 1 where id = ${screenId}`,
        () =>
          PATCH(
            app,
            `/api/v1/screens/${screenId}`,
            { title: "Accueil" },
            withAuth({ headers: { "if-match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
    },
  },
  "DELETE /api/v1/screens/{id}": {
    name: "a deletion beside a deletion that archived it first answers 404",
    run: async () => {
      const { screenId } = await written();
      const answer = await beside(
        (tx) => tx`update screen set archived_at = now() where id = ${screenId}`,
        () => DELETE(app, `/api/v1/screens/${screenId}`, removed),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "SCREEN_NOT_FOUND");
    },
  },
  "PUT /api/v1/boards/{id}/parts/{name}": {
    name: "a part written beside a board held is written once it is let go",
    run: async () => {
      const { boardId } = await written();
      const answer = await beside(
        (tx) => tx`update board set revision = revision where id = ${boardId}`,
        () => PUT(app, `/api/v1/boards/${boardId}/parts/nav.html`, { html: "<nav/>" }, agentKey()),
      );
      expect(answer.status).toBe(200);
    },
  },
  "PUT /api/v1/projects/{id}/variables": {
    name: "two sheets written at once leave one, the later",
    run: async () => {
      const { projectId } = await written();
      const path = `/api/v1/projects/${projectId}/variables`;
      const answers = await Promise.all([
        PUT(app, path, { css: ":root{--a:1}" }, agentKey()),
        PUT(app, path, { css: ":root{--a:2}" }, agentKey()),
      ]);
      expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    },
  },
  "PUT /api/v1/projects/{id}/assets/{name}": {
    name: "two assets of one name written at once leave one",
    run: async () => {
      const { projectId } = await written();
      const path = `/api/v1/projects/${projectId}/assets/logo.png`;
      const body = { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) };
      const answers = await Promise.all([
        PUT(app, path, body, agentKey()),
        PUT(app, path, body, agentKey()),
      ]);
      expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    },
  },
  "POST /api/v1/boards/{id}/files": {
    name: "an image sent beside a deletion of its board answers 404",
    run: async () => {
      const { boardId } = await written();
      const answer = await beside(
        (tx) => tx`update board set archived_at = now() where id = ${boardId}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/files`,
            { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
            key(),
          ),
      );
      expect(answer.status).toBe(404);
    },
  },
  "POST /api/v1/boards/{id}/videos": {
    name: "a video begun beside a deletion of its board answers 404",
    run: async () => {
      const { boardId } = await written();
      const video = smallVideo();
      const answer = await beside(
        (tx) => tx`update board set archived_at = now() where id = ${boardId}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/videos`,
            {
              mediaType: "video/mp4",
              size: video.byteLength,
              sha256: sha256Of(video),
              data: base64(video),
            },
            key(),
          ),
      );
      expect(answer.status).toBe(404);
    },
  },
  "PUT /api/v1/boards/{id}/videos": {
    name: "a video's last part sent beside a deletion of its board answers 404",
    run: async () => {
      const { boardId } = await written();
      const video = smallVideo(SCREEN_LIMITS.videoPartBytes + 1000);
      const begun = await POST<{ data: { upload: string } }>(
        app,
        `/api/v1/boards/${boardId}/videos`,
        {
          mediaType: "video/mp4",
          size: video.byteLength,
          sha256: sha256Of(video),
          data: base64(video.subarray(0, SCREEN_LIMITS.videoPartBytes)),
        },
        key(),
      );
      const answer = await beside(
        (tx) => tx`update board set archived_at = now() where id = ${boardId}`,
        () =>
          PUT(
            app,
            `/api/v1/boards/${boardId}/videos`,
            {
              upload: begun.json.data.upload,
              part: 2,
              data: base64(video.subarray(SCREEN_LIMITS.videoPartBytes)),
            },
            key(),
          ),
      );
      expect(answer.status).toBe(404);
    },
  },
  "PUT /api/v1/boards/{id}/preview": {
    name: "a capture sent beside a deletion of its board answers 404",
    run: async () => {
      const { boardId } = await written();
      const answer = await beside(
        (tx) => tx`update board set archived_at = now() where id = ${boardId}`,
        () =>
          PUT(
            app,
            `/api/v1/boards/${boardId}/preview`,
            { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
            key(),
          ),
      );
      expect(answer.status).toBe(404);
    },
  },
  "POST /api/v1/boards/{id}/copies": {
    name: "a copy asked beside a deletion of its board answers 404",
    run: async () => {
      const { boardId, projectId } = await written();
      const answer = await beside(
        (tx) => tx`update board set archived_at = now() where id = ${boardId}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/copies`,
            { projectId, name: "Maquettes app (copie)" },
            key(),
          ),
      );
      expect(answer.status).toBe(404);
    },
  },
  "POST /api/v1/boards/{id}/exports": {
    name: "two exports asked at once are two exports",
    run: async () => {
      const { boardId } = await written();
      const path = `/api/v1/boards/${boardId}/exports`;
      const answers = await Promise.all([
        POST(app, path, { kind: "archive" }, withAuth()),
        POST(app, path, { kind: "archive" }, withAuth()),
      ]);
      expect(answers.map((answer) => answer.status)).toEqual([201, 201]);
    },
  },
} satisfies Record<WriteRouteOf<"screens">, Case>;
