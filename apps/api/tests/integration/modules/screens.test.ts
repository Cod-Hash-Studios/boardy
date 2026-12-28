import { afterAll, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import { read } from "@app/testing/files";
import { hexOf, themeTokens } from "@app/tooling/colour";
import type { BoardCardDTO, PageDTO } from "@app/types/modules/boards/dto";
import { BOARD_LAYOUT } from "@app/types/modules/boards/layout";
import type { BoundsDTO } from "@app/types/modules/screens/dto";
import { farTileName } from "@app/types/modules/screens/far";
import { SCREENS_JOBS } from "@app/types/modules/screens/jobs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { and, eq, sql } from "drizzle-orm";
import { unzipSync } from "fflate";
import { runAsJob } from "../../../src/common/job-context";
import { env } from "../../../src/config/env";
import { startJobSender, stopJobSender } from "../../../src/db/jobs";
import { rawRows } from "../../../src/db/returning";
import {
  archiveEntries,
  auditLog,
  boardNodes,
  screenExports,
  screenFileRefs,
  screens,
} from "../../../src/db/schema";
import { grantAccess, withTransaction } from "../../../src/db/tenant";
import {
  drawMeasured,
  drawPng,
  evaluate,
  losslessWebp,
  PAGE_LIFE,
} from "../../../src/integrations/headless-browser";
import { JOBS_SCHEMA, migrateJobs } from "../../../src/integrations/pg-boss";
import { holdFiles, releaseFiles } from "../../../src/modules/screens";
import { readBoardToken } from "../../../src/modules/screens/addresses";
import { type FontSource, replaceFontSource } from "../../../src/modules/screens/font-mirror";
import { SERVED_TAG } from "../../../src/modules/screens/html";
import {
  drawBoardPreviewJob,
  drawScreenImageJob,
  drawSectionImageJob,
  drawSlowScreenImageJob,
  exportBoardJob,
} from "../../../src/modules/screens/jobs";
import { createScreensOrigin, namesScreensOrigin } from "../../../src/modules/screens/listener";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { replaceOutsideSource } from "../../../src/modules/screens/outside";
import {
  claimScreenImage,
  releaseScreenImage,
  sheetsOfPages,
} from "../../../src/modules/screens/queries";
import { IMAGE_WAIT, storeFile } from "../../../src/modules/screens/service/common";
import { DRAW_BOUND } from "../../../src/modules/screens/work";
import { EXPORT_BOUND, sweepExpiredExports } from "../../../src/modules/screens/work-exports";
import { drawPageSheets } from "../../../src/modules/screens/work-layouts";
import type { ObjectKey } from "../../../src/modules/storage";
import { expectFail } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, jobsConnection, resetDb, whileLocked } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestUser,
  insertTestZone,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { giveUpForTest, runJobForTest } from "../../helpers/jobs";
import { DELETE, GET, PATCH, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import {
  base64,
  fillScreens,
  maquettesOf,
  ONE_PIXEL_PNG,
  pngHeight,
  pngWidth,
  screenHtml,
  screenWebp,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { screensIsolation } from "./screens.isolation";

/** `screens`: a board's HTML files, what they load, their images, the exports and the bounds (BRD-04 to BRD-07, PRJ-08). */
const app = createTestApp();
// Left to the process's end: the shared suites of this worker write through the same stand-in.
const store = startScreensStore();

const text = (body: string) => ({
  status: 200,
  headers: { "Content-Type": "text/html; charset=utf-8" },
  body: new TextEncoder().encode(body),
});

/** What `script` returns in a page of the browser where `pixels(path)` reads one of these images. */
function inPixels<T>(
  images: Record<string, { type: string; body: Uint8Array }>,
  script: string,
): Promise<T> {
  return evaluate<T>(
    {
      url: "https://pixels.invalid/",
      serve: async (url) => {
        const { pathname } = new URL(url);
        const image = images[pathname];
        if (image)
          return { status: 200, headers: { "Content-Type": image.type }, body: image.body };
        return pathname === "/" ? text("<!doctype html><html><body></body></html>") : null;
      },
      width: 100,
      height: 100,
      scale: 1,
    },
    `(async () => {
      const pixels = async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      ${script}
    })()`,
  );
}

beforeAll(async () => {
  await migrateJobs(jobsConnection(), SCREENS_JOBS);
  await startJobSender();
});
afterAll(async () => {
  setSystemTime();
  await stopJobSender();
});

beforeEach(async () => {
  setSystemTime();
  await resetDb();
  clearTestUser();
  store.reset();
  startScreensStore();
});

interface Screen {
  id: string;
  boardId: string;
  pageId: string;
  parentId: string | null;
  path: string;
  title: string;
  sha256: string;
  size: number;
  x: number;
  y: number;
  w: number;
  h: number;
  url: string;
  image: { small: string | null; large: string | null; drawnAt: string | null; drawing: boolean };
  warnings: string[];
  missingParts: string[];
  writtenAt: string;
  writtenByAgent: boolean;
  revision: number;
}
interface Place {
  id: string;
  parentId: string | null;
  path: string;
  url: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  imageUrl: string | null;
  writtenAt: string;
  revision: number;
}
interface Page {
  id: string;
  nodes: { id: string; object: { kind: string; fileKey?: string; url?: string } | null }[];
  screens: Place[];
  revision: number;
}
type Answer<T> = { data: T; code?: string; detail?: string };

const key = (extra: Record<string, string> = {}) =>
  withAuth({ headers: { "idempotency-key": crypto.randomUUID(), ...extra } });
const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });
/**
 * A screen, a part, the sheet and an asset are written by an agent alone: through the link `pomelo()` makes for the person it signs in, its bearer and no cookie.
 */
let agentSecret = "";
const agentKey = () =>
  withAgent(agentSecret, { headers: { "idempotency-key": crypto.randomUUID() } });
/** A link of the person over their project, which `agentKey()` writes with from then on. */
async function linkOf(userId: string, organizationId: string, projectId: string) {
  agentSecret = (await insertTestAgentLink(userId, organizationId, { projects: [projectId] }))
    .secret;
}

/** Nathaniel, owner of Cod'Hash, Pomelo and its board Maquettes app. */
async function pomelo(role: "owner" | "editor" | "viewer" = "owner") {
  const { user, org } = await signInMember(role);
  const made = await maquettesOf(org.id);
  await linkOf(user.id, org.id, made.projectId);
  return { user, org, ...made };
}

function write(boardId: string, path: string, body: Record<string, unknown>) {
  return PUT<Answer<Screen>>(app, `/api/v1/boards/${boardId}/screens/${path}`, body, agentKey());
}

async function readPage(pageId: string): Promise<Page> {
  return (await GET<Answer<Page>>(app, `/api/v1/pages/${pageId}`, withAuth())).json.data;
}

/** What the screens' origin answers an address, as a visitor's browser would read it. */
async function served(url: string) {
  const answer = await serveScreensFile(url);
  return answer ? { ...answer, text: new TextDecoder().decode(answer.body) } : null;
}

const attempt = () => ({ jobId: crypto.randomUUID(), attempt: 1 });

describe("a screen written (BRD-07)", () => {
  it("BRD-07: a screen written appears on its board's page, at its path, the agent's place by default", async () => {
    const { boardId, pageId } = await pomelo();
    const first = await write(boardId, "home.html", { html: screenHtml("Accueil") });
    expect(first.status).toBe(200);
    expect(first.json.data).toMatchObject({
      path: "home.html",
      title: "home",
      pageId,
      parentId: null,
      x: 0,
      y: BOARD_LAYOUT.nameBand,
      w: SCREEN_LIMITS.defaultW,
      h: SCREEN_LIMITS.defaultH,
      warnings: [],
      missingParts: [],
      writtenByAgent: true,
      revision: 1,
      image: { small: null, large: null, drawing: true },
    });
    const second = await write(boardId, "signup.html", { html: screenHtml("Inscription") });
    // The next lands right of the first, a screen's gap between them.
    expect([second.json.data.x, second.json.data.y]).toEqual([
      SCREEN_LIMITS.defaultW + BOARD_LAYOUT.screenGap,
      BOARD_LAYOUT.nameBand,
    ]);
    const page = await readPage(pageId);
    expect(page.screens.map((screen) => screen.path)).toEqual(["home.html", "signup.html"]);
    expect(page.screens[0]?.url).toStartWith("http://localhost:3003/b/");
    // Its version, and the fingerprint of what the board adds to it (`SERVED_TAG`).
    expect(page.screens[0]?.url).toEndWith(`/home.html?v=1.${SERVED_TAG}`);
    // Each write records its entry, which the realtime stream carries to every open board.
    const entries = await db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.action, "screen.written"));
    expect(entries).toHaveLength(2);
  });

  it("BRD-07: a screen written again is changed in place, its file and revision new, its page past its revision", async () => {
    const { boardId, pageId } = await pomelo();
    const made = await write(boardId, "home.html", {
      html: screenHtml("Accueil"),
      x: 40,
      y: 50,
    });
    const before = await readPage(pageId);
    const changed = await write(boardId, "home.html", {
      html: screenHtml("Accueil v2"),
      title: "Accueil",
    });
    expect(changed.status).toBe(200);
    expect(changed.json.data.id).toBe(made.json.data.id);
    expect(changed.json.data.revision).toBe(2);
    expect(changed.json.data.sha256).not.toBe(made.json.data.sha256);
    // Its place is the batch's once on the board: a rewrite keeps it.
    expect([changed.json.data.x, changed.json.data.y, changed.json.data.title]).toEqual([
      40,
      50,
      "Accueil",
    ]);
    const after = await readPage(pageId);
    expect(after.revision).toBeGreaterThan(before.revision);
    expect(after.screens).toHaveLength(1);
    const file = await GET<Answer<{ html: string; sha256: string }>>(
      app,
      `/api/v1/boards/${boardId}/screens/home.html`,
      withAuth(),
    );
    expect(file.json.data.html).toBe(screenHtml("Accueil v2"));
    expect(file.json.data.sha256).toBe(changed.json.data.sha256);
  });

  it("two writes of one new path at once make one screen, the later its change", async () => {
    const { boardId } = await pomelo();
    const answers = await Promise.all([
      write(boardId, "signup.html", { html: screenHtml("Inscription") }),
      write(boardId, "signup.html", { html: screenHtml("Inscription v2") }),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect(answers[0]?.json.data.id).toBe(answers[1]?.json.data.id);
    expect(answers.map((answer) => answer.json.data.revision).sort()).toEqual([1, 2]);
  });

  it("lands on the page, the section and the place asked; a section of another page is refused", async () => {
    const { boardId, pageId, otherPageId, org } = await pomelo();
    const sectionId = crypto.randomUUID();
    await db.insert(boardNodes).values([
      {
        id: sectionId,
        organizationId: org.id,
        pageId: otherPageId,
        kind: "zone",
        depth: 0,
        name: "Onboarding",
        x: 0,
        y: 0,
        w: 900,
        h: 900,
      },
    ]);
    const placed = await write(boardId, "home.html", {
      html: screenHtml("Accueil"),
      pageId: otherPageId,
      parentId: sectionId,
      x: 10,
      y: 20,
      w: 1440,
      h: 900,
    });
    expect(placed.json.data).toMatchObject({
      pageId: otherPageId,
      parentId: sectionId,
      x: 10,
      y: 20,
      w: 1440,
      h: 900,
    });
    const refused = await write(boardId, "signup.html", {
      html: screenHtml("Inscription"),
      pageId,
      parentId: sectionId,
    });
    expect(refused.status).toBe(400);
    expectFail(refused.json, "SCREEN_PARENT_INVALID");
  });

  it("places a screen written with no place inside its section, below its title band, in rows of six", async () => {
    const { boardId, pageId, org } = await pomelo();
    const sectionId = crypto.randomUUID();
    const zoneId = crypto.randomUUID();
    await db.insert(boardNodes).values([
      {
        id: zoneId,
        organizationId: org.id,
        pageId,
        kind: "zone",
        depth: 0,
        name: "Jeu",
        x: 1000,
        y: 2000,
        w: 9000,
        h: 9000,
      },
      {
        id: sectionId,
        organizationId: org.id,
        pageId,
        kind: "section",
        parentId: zoneId,
        depth: 1,
        name: "Accueil",
        x: 1200,
        y: 2200,
        w: 8000,
        h: 8000,
      },
    ]);
    const L = BOARD_LAYOUT;
    const places: { x: number; y: number }[] = [];
    for (let i = 0; i < 7; i++) {
      const made = await write(boardId, `s${i}.html`, {
        html: screenHtml(`S${i}`),
        parentId: sectionId,
      });
      places.push({ x: made.json.data.x, y: made.json.data.y });
    }
    const top = 2200 + L.titleBand + L.nameBand;
    expect(places[0]).toEqual({ x: 1200 + L.sectionPadding, y: top });
    expect(places[5]).toEqual({
      x: 1200 + L.sectionPadding + 5 * (SCREEN_LIMITS.defaultW + L.screenGap),
      y: top,
    });
    // The seventh starts a row, below the row's screens, its gap and the next name band.
    expect(places[6]).toEqual({
      x: 1200 + L.sectionPadding,
      y: top + SCREEN_LIMITS.defaultH + L.rowGap + L.nameBand,
    });
  });

  it("refuses a path that leaves its board, by its spelling (the plan's threats)", async () => {
    const { boardId } = await pomelo();
    for (const path of [
      "..%2Fsecret.html",
      "a%2Fb.html",
      "Home.html",
      "home.htm",
      "home.html.txt",
      "..html",
      ".home.html",
    ]) {
      const answer = await write(boardId, path, { html: screenHtml("x") });
      expect([path, answer.status]).toEqual([path, 400]);
    }
    expect(await db.select().from(screens)).toHaveLength(0);
  });

  it("refuses an HTML past 2 MB, counting its UTF-8 bytes", async () => {
    const { boardId } = await pomelo();
    const answer = await write(boardId, "big.html", {
      html: `<p>${"é".repeat(SCREEN_LIMITS.htmlBytes / 2)}</p>`,
    });
    expect(answer.status).toBe(413);
    expectFail(answer.json, "FILE_TOO_LARGE");
  });

  it("refuses a viewer: whoever may only look writes nothing", async () => {
    const { boardId, org, projectId } = await pomelo();
    const viewer = await insertTestUser();
    await addTestMember(org.id, viewer.id, "viewer");
    await setTestUser(viewer, createTestSession(viewer.id, { activeOrganizationId: org.id }));
    // The viewer's link holds write_screens, as every new link does: `edit` refuses it all the same.
    await linkOf(viewer.id, org.id, projectId);
    const answer = await write(boardId, "home.html", { html: screenHtml("x") });
    expect(answer.status).toBe(403);
    expectFail(answer.json, "FORBIDDEN");
  });

  it("answers a screen's file as JSON with nosniff and a sandboxed policy: opened in a tab, it runs nothing", async () => {
    const { boardId } = await pomelo();
    await write(boardId, "home.html", { html: `<script>alert(1)</script>` });
    const answer = await GET(app, `/api/v1/boards/${boardId}/screens/home.html`, withAuth());
    expect(answer.raw.headers.get("content-type")).toStartWith("application/json");
    expect(answer.raw.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.raw.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  });
});

describe("what a screen may load, and what its agent sees", () => {
  it("keeps a write that loads from elsewhere, and answers a warning each, naming the catalogue's form", async () => {
    const { boardId } = await pomelo();
    const html = `<!doctype html><html><head>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=Comic+Neue">
      <script src="https://cdn.example.com/app.js"></script><script src="http://plain.example.com/app.js"></script>
      <link rel="stylesheet" href="fonts/inter.css"><link rel="stylesheet" href="fonts/papyrus.css">
    </head><body><img src="https://images.example.com/a.jpg"><iframe src="https://player.example.com/v/1"></iframe>
    <img src="assets/logo.png"><img src="data:image/png;base64,${"A".repeat(2000)}"></body></html>`;
    const answer = await write(boardId, "home.html", { html });
    expect(answer.status).toBe(200);
    const warnings = answer.json.data.warnings;
    // A Google Fonts sheet is served as the origin's own (`withOwnFonts()`): only a family no
    // source has is named. The suite's source is none, so Comic Neue and Papyrus are such.
    expect(warnings.some((line) => line.startsWith("fonts.googleapis.com is not reached"))).toBe(
      false,
    );
    expect(
      warnings.some((line) => line.startsWith("Comic Neue is no family Google Fonts has")),
    ).toBe(true);
    // Another site's file loads over https: only an http address and a frame are named.
    expect(
      warnings.filter((line) => line.includes("is not loaded")).map((line) => line.split(" ")[0]),
    ).toEqual(["plain.example.com", "player.example.com"]);
    expect(warnings.some((line) => line.startsWith("fonts/papyrus.css names no family"))).toBe(
      true,
    );
    expect(warnings.some((line) => line.startsWith("assets/logo.png is not in the project"))).toBe(
      true,
    );
    expect(warnings.some((line) => line.startsWith("a data: address costs"))).toBe(true);
    expect(warnings.some((line) => line.includes("fonts/inter.css is not"))).toBe(false);
    // The outline reads them back.
    const read = await GET<Answer<Screen>>(
      app,
      `/api/v1/screens/${answer.json.data.id}`,
      withAuth(),
    );
    expect(read.json.data.warnings).toEqual(warnings);
  });

  it("serves a screen from its own origin, sandboxed, loading as a web page does and setting no cookie", async () => {
    const { boardId } = await pomelo();
    const written = await write(boardId, "home.html", { html: screenHtml("Accueil") });
    const answer = await served(written.json.data.url);
    expect(answer?.status).toBe(200);
    const policy = answer?.headers["Content-Security-Policy"] ?? "";
    expect(policy).toContain("sandbox allow-scripts");
    expect(policy).toContain("default-src 'none'");
    // It loads its own files and any site's over https, and nothing over http.
    expect(policy).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval' https:");
    expect(policy).toContain("img-src 'self' data: blob: https:");
    // What it made itself too, `blob:`: how a 3D model's textures are read back from its bytes.
    expect(policy).toContain("connect-src 'self' data: blob: https:");
    expect(policy).not.toMatch(/-src[^;]* http:/);
    // What holds it is the sandbox: no session's origin, no frame inside it, no form, no base moved.
    expect(policy).not.toContain("allow-same-origin");
    expect(policy).not.toContain("allow-forms");
    expect(policy).not.toContain("allow-top-navigation");
    expect(policy).not.toContain("frame-src");
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(Object.keys(answer?.headers ?? {}).map((name) => name.toLowerCase())).not.toContain(
      "set-cookie",
    );
    // The prototype's links are handed to the player (PRO-02).
    expect(answer?.text).toContain('data-boardy="links"');
  });

  it("PRO-07: a real run's address lets the page take the pointer, and nothing else more (0032)", async () => {
    const { boardId } = await pomelo();
    const written = await write(boardId, "home.html", { html: screenHtml("Accueil") });
    const url = written.json.data.url;
    const flagsOf = async (address: string) =>
      /^sandbox ([^;]*);/.exec(
        (await served(address))?.headers["Content-Security-Policy"] ?? "",
      )?.[1];
    expect(await flagsOf(url)).toBe("allow-scripts");
    expect(await flagsOf(`${url}&run=1`)).toBe("allow-scripts allow-pointer-lock");
    // The rest of the policy is the same, and no other word opens anything.
    const policies = await Promise.all(
      [url, `${url}&run=1`].map(async (address) =>
        (await served(address))?.headers["Content-Security-Policy"]?.replace(/^sandbox [^;]*;/, ""),
      ),
    );
    expect(policies[1]).toBe(policies[0]);
    expect(await flagsOf(`${url}&run=allow-same-origin`)).toBe("allow-scripts");
    // Still kept by the browser at its version's address, and asked again at another.
    expect((await served(`${url}&run=1`))?.headers["Cache-Control"]).toContain("max-age");
    const other = `${url.split("?")[0]}?run=1`;
    expect(await flagsOf(other)).toBe("allow-scripts allow-pointer-lock");
    expect((await served(other))?.headers["Cache-Control"]).toBe("no-cache");
  });

  it("refuses an address forged, expired, or of another board's token for this board's path", async () => {
    const { boardId } = await pomelo();
    const written = await write(boardId, "home.html", { html: screenHtml("Accueil") });
    const url = new URL(written.json.data.url);
    const [, , token = ""] = url.pathname.split("/");
    const [payload = "", signature = ""] = token.split(".");
    // Its first character changed for another: every bit of it is the signature's, where a fixed
    // ending met the real one by chance, one run in a few hundred.
    const other = signature.startsWith("A") ? "B" : "A";
    const forged = `${url.origin}/b/${payload}.${other}${signature.slice(1)}/home.html`;
    expect(await serveScreensFile(forged)).toBeNull();
    expect(readBoardToken(token, Date.now() + 2 * 3600 * 1000)).toBeNull();
    expect(await serveScreensFile(`${url.origin}/b/${token}/../home.html`)).toBeNull();
    expect(
      await serveScreensFile(written.json.data.url.replace("localhost:3003", "localhost:3001")),
    ).toBeNull();
  });

  it("serves the font catalogue, its CSS naming woff2 files beside it, readable by a sandboxed frame", async () => {
    const { boardId } = await pomelo();
    const written = await write(boardId, "home.html", { html: screenHtml("Accueil") });
    const base = written.json.data.url.replace(/home\.html(\?.*)?$/, "");
    const css = await served(`${base}fonts/inter.css`);
    expect(css?.status).toBe(200);
    expect(css?.text).toContain("font-family: 'Inter'");
    const file = /url\((inter\/[^)]+\.woff2)\)/.exec(css?.text ?? "")?.[1] ?? "";
    const woff2 = await served(`${base}fonts/${file}`);
    expect(woff2?.headers["Content-Type"]).toBe("font/woff2");
    // A sandboxed frame's origin is opaque: its fonts load in CORS mode.
    expect(woff2?.headers["Access-Control-Allow-Origin"]).toBe("*");
    expect(new TextDecoder().decode(woff2?.body.subarray(0, 4))).toBe("wOF2");
    for (const family of [
      "inter",
      "geist",
      "roboto",
      "open-sans",
      "lato",
      "montserrat",
      "poppins",
      "source-sans-3",
      "nunito",
      "dm-sans",
      "space-grotesk",
      "ibm-plex-sans",
    ]) {
      expect([family, (await served(`${base}fonts/${family}.css`))?.status]).toEqual([family, 200]);
    }
  });

  it("serves any other open family: read from its source once, kept, and a Google Fonts sheet as its own", async () => {
    const asked: string[] = [];
    const face = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 1, 2, 3]);
    const source: FontSource = {
      family: async (slug) => {
        asked.push(slug);
        if (slug === "slow-one") return { kind: "unreached" };
        if (slug !== "onest") return { kind: "absent" };
        return {
          kind: "family",
          family: "Onest",
          css: "@font-face{font-family:'Onest';src:url(onest/onest-latin-wght-normal.woff2) format('woff2')}",
          files: ["onest-latin-wght-normal.woff2"],
        };
      },
      file: async (slug, file) => {
        asked.push(`${slug}/${file}`);
        return face;
      },
    };
    const undo = replaceFontSource(source);
    try {
      const { boardId } = await pomelo();
      const html = `<!doctype html><html><head>
        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;700&amp;family=DM+Sans&amp;display=swap" rel="stylesheet">
        <style>@import url('https://fonts.googleapis.com/css2?family=Onest&display=swap');</style>
        <link rel="stylesheet" href="fonts/papyrus.css"><link rel="stylesheet" href="fonts/slow-one.css">
      </head><body>Bonjour</body></html>`;
      const written = await write(boardId, "home.html", { html });
      // Papyrus is no family; one whose source did not answer is not said absent.
      expect(written.json.data.warnings.map((line) => line.split(" ")[0])).toEqual([
        "fonts/papyrus.css",
      ]);
      const page = await served(written.json.data.url);
      expect(page?.text).toContain(
        '<link rel="stylesheet" href="fonts/onest.css"><link rel="stylesheet" href="fonts/dm-sans.css">',
      );
      expect(page?.text).toContain('<style>@import url("fonts/onest.css");</style>');
      expect(page?.text).not.toContain("googleapis.com/css2");
      // The file itself is the one written.
      const read = await GET<Answer<{ html: string }>>(
        app,
        `/api/v1/boards/${boardId}/screens/home.html`,
        withAuth(),
      );
      expect(read.json.data.html).toBe(html);

      const base = written.json.data.url.replace(/home\.html(\?.*)?$/, "");
      const css = await served(`${base}fonts/onest.css`);
      expect(css?.headers["Content-Type"]).toBe("text/css; charset=utf-8");
      expect(css?.text).toContain("url(onest/onest-latin-wght-normal.woff2)");
      const woff2 = await served(`${base}fonts/onest/onest-latin-wght-normal.woff2`);
      expect(woff2?.headers["Content-Type"]).toBe("font/woff2");
      expect(woff2?.headers["Access-Control-Allow-Origin"]).toBe("*");
      expect(woff2?.body).toEqual(face);
      // A file its sheet does not name is not asked for, nor is a catalogue family's.
      expect(await served(`${base}fonts/onest/onest-greek-wght-normal.woff2`)).toBeNull();
      expect(await served(`${base}fonts/papyrus.css`)).toBeNull();
      expect(asked.filter((entry) => entry.startsWith("onest"))).toEqual([
        "onest",
        "onest/onest-latin-wght-normal.woff2",
      ]);
      expect(asked).not.toContain("dm-sans");

      // Kept: with no source at all, the family is still served, and nothing else is.
      replaceFontSource(null);
      expect((await served(`${base}fonts/onest.css`))?.text).toContain("font-family:'Onest'");
      expect((await served(`${base}fonts/onest/onest-latin-wght-normal.woff2`))?.body).toEqual(
        face,
      );
      expect(await served(`${base}fonts/fredoka.css`)).toBeNull();
    } finally {
      undo();
    }
  });

  it("serves a project's assets and its variables sheet beside its screens", async () => {
    const { boardId, projectId } = await pomelo();
    const asset = await PUT<Answer<{ path: string; sha256: string; size: number }>>(
      app,
      `/api/v1/projects/${projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      agentKey(),
    );
    expect(asset.status).toBe(200);
    expect(asset.json.data).toMatchObject({
      path: "assets/logo.png",
      size: ONE_PIXEL_PNG.byteLength,
    });
    const sheet = await PUT(
      app,
      `/api/v1/projects/${projectId}/variables`,
      { css: ":root{--brand:#f60}" },
      agentKey(),
    );
    expect(sheet.status).toBe(200);
    const written = await write(boardId, "home.html", {
      html: screenHtml(
        "Accueil",
        '<link rel="stylesheet" href="variables.css"><img src="assets/logo.png">',
      ),
    });
    expect(written.json.data.warnings).toEqual([]);
    const base = written.json.data.url.replace(/home\.html(\?.*)?$/, "");
    expect((await served(`${base}assets/logo.png`))?.headers["Content-Type"]).toBe("image/png");
    expect((await served(`${base}variables.css`))?.text).toBe(":root{--brand:#f60}");
    expect(await served(`${base}assets/missing.png`)).toBeNull();
  });

  it("holds a 3D model as an asset, its type read from its bytes, and serves it to a screen's script", async () => {
    const { boardId, projectId } = await pomelo();
    const send = (name: string, data: string | Uint8Array) =>
      PUT(
        app,
        `/api/v1/projects/${projectId}/assets/${name}`,
        { mediaType: "model/gltf-binary", data: base64(data) },
        agentKey(),
      );
    // A GLB of version 2, its header alone: `glTF`, the version, its length.
    const model = new Uint8Array([...new TextEncoder().encode("glTF"), 2, 0, 0, 0, 12, 0, 0, 0]);
    expect((await send("chair.glb", model)).status).toBe(200);
    expect((await send("page.glb", "<!doctype html><script>alert(1)</script>")).status).toBe(415);
    expect((await send("chair.png", model)).status).toBe(415);
    const written = await write(boardId, "scene.html", {
      html: screenHtml("Scène", '<script type="module">fetch("assets/chair.glb")</script>'),
    });
    expect(written.json.data.warnings).toEqual([]);
    const base = written.json.data.url.replace(/scene\.html(\?.*)?$/, "");
    const file = await served(`${base}assets/chair.glb`);
    expect(file?.headers["Content-Type"]).toBe("model/gltf-binary");
    expect(file?.headers["Access-Control-Allow-Origin"]).toBe("*");
  });

  it("refuses an asset whose bytes are another type than its name and declaration, and one past 10 MB", async () => {
    const { projectId } = await pomelo();
    const page = await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/logo.png`,
      {
        mediaType: "image/png",
        data: base64("<!doctype html><script>alert(1)</script>"),
      },
      agentKey(),
    );
    expect(page.status).toBe(415);
    expectFail(page.json, "FILE_TYPE_REFUSED");
    const misnamed = await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/logo.jpg`,
      {
        mediaType: "image/png",
        data: base64(ONE_PIXEL_PNG),
      },
      agentKey(),
    );
    expect(misnamed.status).toBe(415);
    const big = new Uint8Array(SCREEN_LIMITS.fileBytes + 1);
    big.set(ONE_PIXEL_PNG);
    const tooLarge = await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/big.png`,
      {
        mediaType: "image/png",
        data: base64(big),
      },
      agentKey(),
    );
    expect(tooLarge.status).toBe(413);
    expectFail(tooLarge.json, "FILE_TOO_LARGE");
    // The bound is the 10 MB people read: a file of 10.4 MB is past it.
    const decimal = new Uint8Array(10_400_000);
    decimal.set(ONE_PIXEL_PNG);
    const past = await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/past.png`,
      { mediaType: "image/png", data: base64(decimal) },
      agentKey(),
    );
    expect(past.status).toBe(413);
    expect((past.json as { detail?: string }).detail).toBe("The file is larger than 10 MB");
    const svg = await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/icon.svg`,
      {
        mediaType: "image/svg+xml",
        data: base64('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'),
      },
      agentKey(),
    );
    expect(svg.status).toBe(200);
  });

  it("BRD-07: draws a screen's image at 640 and 1280 wide, answered drawing, then ready", async () => {
    const { boardId, org } = await pomelo();
    const written = await write(boardId, "home.html", { html: screenHtml("Accueil") });
    const image = `/api/v1/boards/${boardId}/screens/home.html/image`;
    const before = await GET<Answer<{ status: string; url: string | null }>>(
      app,
      image,
      withAuth(),
    );
    expect(before.json.data).toMatchObject({ status: "drawing", url: null });
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: written.json.data.id },
      attempt(),
    );
    const small = await GET<Answer<{ status: string; url: string; width: number }>>(
      app,
      image,
      withAuth(),
    );
    // A lossless WebP, said so: what an agent names the file it keeps by, and its connector the image it hands over.
    expect(small.json.data).toMatchObject({
      status: "ready",
      width: 640,
      data: null,
      mediaType: "image/webp",
    });
    expect(small.json.data.url).toContain("/small.webp?v=");
    expect((await serveScreensFile(small.json.data.url))?.headers["Content-Type"]).toBe(
      "image/webp",
    );
    // Asked for, the image itself comes in the answer: what the connector hands an agent.
    const embedded = await GET<Answer<{ data: string; mediaType: string }>>(
      app,
      image,
      withAuth({ query: { embed: "true" } }),
    );
    expect(embedded.json.data.mediaType).toBe("image/webp");
    expect(screenWebp(Uint8Array.from(Buffer.from(embedded.json.data.data, "base64"))).width).toBe(
      640,
    );
    expect(
      screenWebp((await serveScreensFile(small.json.data.url))?.body ?? new Uint8Array()).width,
    ).toBe(640);
    const large = await GET<Answer<{ url: string }>>(
      app,
      image,
      withAuth({ query: { size: "large" } }),
    );
    expect(
      screenWebp((await serveScreensFile(large.json.data.url))?.body ?? new Uint8Array()).width,
    ).toBe(1280);
    const read = await GET<Answer<Screen>>(
      app,
      `/api/v1/screens/${written.json.data.id}`,
      withAuth(),
    );
    expect(read.json.data.image.drawing).toBe(false);
    // A newer write keeps the last image while its own is drawn.
    await write(boardId, "home.html", { html: screenHtml("Accueil v2") });
    const reread = await GET<Answer<Screen>>(
      app,
      `/api/v1/screens/${written.json.data.id}`,
      withAuth(),
    );
    expect(reread.json.data.image.drawing).toBe(true);
    expect(reread.json.data.image.small).not.toBeNull();
    // Resized, it keeps the width its image was drawn at, then is drawn at its new one.
    const { pageId } = (
      await GET<Answer<Screen>>(app, `/api/v1/screens/${written.json.data.id}`, withAuth())
    ).json.data;
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: written.json.data.id },
      attempt(),
    );
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      { changes: [{ op: "resizeScreen", id: written.json.data.id, x: 0, y: 96, w: 600, h: 844 }] },
      key(),
    );
    const resized = (await readPage(pageId)).screens[0] as Place & { imageW: number | null };
    expect(resized.imageW).toBe(SCREEN_LIMITS.defaultW);
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: written.json.data.id },
      attempt(),
    );
    const redrawn = (await readPage(pageId)).screens[0] as Place & {
      imageW: number | null;
      thumbUrl: string | null;
    };
    expect(redrawn.imageW).toBe(600);
    // Its address changes with the drawing, so no cache serves the old image stretched.
    expect(redrawn.imageUrl).not.toBe(resized.imageUrl);
    // Drawn with it, its thumbnail: what a board reads of a screen from afar, `thumbWidth` wide
    // and a fraction of its image's weight, at an address that changes with the drawing too.
    expect(redrawn.thumbUrl).toContain("/thumb.webp?v=");
    const thumbnail = (await served(redrawn.thumbUrl as string))?.body as Uint8Array;
    const whole = (await served(redrawn.imageUrl as string))?.body as Uint8Array;
    const widthOf = (image: Uint8Array) => screenWebp(image).width;
    expect(widthOf(thumbnail)).toBe(SCREEN_LIMITS.thumbWidth);
    expect(widthOf(whole)).toBeGreaterThan(SCREEN_LIMITS.thumbWidth);
    expect(thumbnail.length).toBeLessThan(whole.length);
  }, 60_000);

  it("draws a screen in its fonts, from the catalogue, and holds its script in the sandbox: no cookie, no request out", async () => {
    const { boardId } = await pomelo();
    const written = await write(boardId, "home.html", {
      html: `<!doctype html><html><head><link rel="stylesheet" href="fonts/inter.css"></head><body style="font-family:Inter"><p>Bonjour</p></body></html>`,
    });
    const seen = await evaluate<{ font: boolean; cookie: string; fetched: string }>(
      { url: written.json.data.url, serve: serveScreensFile, width: 390, height: 844, scale: 1 },
      `(async () => {
        await document.fonts.ready;
        let cookie;
        try { cookie = document.cookie; } catch (error) { cookie = "refused"; }
        let fetched;
        try { await fetch("http://localhost:3001/api/v1/me"); fetched = "reached"; } catch (error) { fetched = "refused"; }
        return { font: document.fonts.check("16px Inter"), cookie, fetched };
      })()`,
    );
    expect(seen).toEqual({ font: true, cookie: "refused", fetched: "refused" });
  }, 60_000);
});

describe("parts", () => {
  it("resolves a part one level deep when it serves a screen, shows a missing one empty, and lists it", async () => {
    const { boardId } = await pomelo();
    const part = await PUT<Answer<{ path: string; usedBy: string[] }>>(
      app,
      `/api/v1/boards/${boardId}/parts/nav.html`,
      { html: '<nav>Menu</nav><boardy-part src="parts/inner.html"></boardy-part>' },
      agentKey(),
    );
    expect(part.status).toBe(200);
    expect(part.json.data).toMatchObject({ path: "parts/nav.html", usedBy: [] });
    const written = await write(boardId, "home.html", {
      html: screenHtml(
        "Accueil",
        '<boardy-part src="parts/nav.html"></boardy-part><boardy-part src="parts/footer.html"/>',
      ),
    });
    expect(written.json.data.missingParts).toEqual(["parts/footer.html"]);
    const page = await served(written.json.data.url);
    expect(page?.text).toContain(
      '<boardy-part src="parts/nav.html"><nav>Menu</nav><boardy-part src="parts/inner.html"></boardy-part></boardy-part>',
    );
    expect(page?.text).toContain('<boardy-part data-missing="parts/footer.html"></boardy-part>');
  });

  it("a part written changes every screen that includes it: their frames reload and their images are drawn again", async () => {
    const { boardId } = await pomelo();
    const home = await write(boardId, "home.html", {
      html: screenHtml("Accueil", '<boardy-part src="parts/nav.html"></boardy-part>'),
    });
    await write(boardId, "about.html", { html: screenHtml("À propos") });
    const part = await PUT<Answer<{ usedBy: string[] }>>(
      app,
      `/api/v1/boards/${boardId}/parts/nav.html`,
      { html: "<nav>Menu</nav>" },
      agentKey(),
    );
    expect(part.json.data.usedBy).toEqual(["home.html"]);
    const after = await GET<Answer<Screen>>(
      app,
      `/api/v1/screens/${home.json.data.id}`,
      withAuth(),
    );
    expect(after.json.data.revision).toBe(2);
    expect(after.json.data.writtenAt > home.json.data.writtenAt).toBe(true);
    expect(after.json.data.missingParts).toEqual([]);
    const file = await GET<Answer<{ html: string }>>(
      app,
      `/api/v1/boards/${boardId}/parts/nav.html`,
      withAuth(),
    );
    expect(file.json.data.html).toBe("<nav>Menu</nav>");
  });
});

describe("DSG-06: components", () => {
  const bouton = (label: string) =>
    `<script type="application/json" data-cb-component>{"settings":{"ton":{"values":["vif","doux"],"default":"doux"}}}</script><button class="b">${label} <slot></slot></button>`;

  it("a screen shows a component changed at another address, by itself or by the parts that use it", async () => {
    const { boardId } = await pomelo();
    const part = (name: string, html: string) =>
      PUT<Answer<{ usedBy: string[] }>>(
        app,
        `/api/v1/boards/${boardId}/parts/${name}.html`,
        { html },
        agentKey(),
      );
    // The screens before the component: what they lack is named, whoever asks for it.
    await part("nav", "<nav><cb-bouton>Entrer</cb-bouton></nav>");
    const direct = await write(boardId, "a.html", {
      html: screenHtml("A", '<cb-bouton ton="vif">Oui</cb-bouton>'),
    });
    const included = await write(boardId, "b.html", {
      html: screenHtml("B", '<boardy-part src="parts/nav.html"></boardy-part>'),
    });
    await write(boardId, "c.html", { html: screenHtml("C") });
    for (const screen of [direct, included])
      expect(screen.json.data.missingParts).toEqual(["parts/bouton.html"]);

    expect((await part("bouton", bouton("Ah"))).json.data.usedBy).toEqual(["a.html", "b.html"]);
    const urls: string[] = [];
    for (const [screen, button] of [
      [direct, '<button data-ton="vif" class="b">Ah Oui</button>'],
      [included, '<button data-ton="doux" class="b">Ah Entrer</button>'],
    ] as const) {
      const now = await GET<Answer<Screen>>(
        app,
        `/api/v1/screens/${screen.json.data.id}`,
        withAuth(),
      );
      expect(now.json.data.missingParts).toEqual([]);
      expect(now.json.data.url).not.toBe(screen.json.data.url);
      expect((await served(now.json.data.url))?.text.replace(/ data-cb-at="\d+"/g, "")).toContain(
        button,
      );
      urls.push(now.json.data.url);
    }
    // Changed again: every page kept at the address before is asked at another.
    await part("bouton", bouton("Oh"));
    for (const [index, screen] of [direct, included].entries()) {
      const now = await GET<Answer<Screen>>(
        app,
        `/api/v1/screens/${screen.json.data.id}`,
        withAuth(),
      );
      expect(now.json.data.url).not.toBe(urls[index]);
      expect((await served(now.json.data.url))?.text).toContain("Oh ");
    }
  });

  it("refuses a screen its components' own files would make too large", async () => {
    const { boardId } = await pomelo();
    const heavy = { html: `<p>${"x".repeat(SCREEN_LIMITS.partBytes - 7)}</p>` };
    await PUT(app, `/api/v1/boards/${boardId}/parts/lourd.html`, heavy, agentKey());
    await PUT(
      app,
      `/api/v1/boards/${boardId}/parts/pile.html`,
      { html: `<div>${"<cb-lourd></cb-lourd>".repeat(20)}</div>` },
      agentKey(),
    );
    const refused = await write(boardId, "a.html", {
      html: screenHtml("A", "<cb-pile></cb-pile>"),
    });
    expect(refused.status).toBe(413);
  });
});

describe("a screen arranged by hand (BRD-04, BRD-05)", () => {
  it("BRD-04: a screen moved into a section belongs to it, and follows the zone it sits in", async () => {
    const { boardId, pageId, org } = await pomelo();
    const zoneId = await insertTestZone(org.id, pageId);
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const moved = await POST<Answer<{ applied: number; skipped: unknown[] }>>(
      app,
      `/api/v1/pages/${pageId}/changes`,
      { changes: [{ op: "reparentScreen", id: home.id, parentId: zoneId, x: 100, y: 100 }] },
      key(),
    );
    expect(moved.json.data).toMatchObject({ applied: 1, skipped: [] });
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      { changes: [{ op: "move", id: zoneId, x: 50, y: -10 }] },
      key(),
    );
    const page = await readPage(pageId);
    expect(page.screens[0]).toMatchObject({ parentId: zoneId, x: 150, y: 90 });
    const resized = await POST<Answer<{ applied: number }>>(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          { op: "resizeScreen", id: home.id, x: 0, y: 0, w: 1440, h: 900 },
          { op: "moveScreen", id: crypto.randomUUID(), x: 0, y: 0 },
        ],
      },
      key(),
    );
    expect(resized.json.data).toMatchObject({ applied: 1 });
    const after = (await readPage(pageId)).screens[0] as Place & { imageW: number | null };
    // Resized by its width: its height stays its content's until the drawing measures it again.
    expect(after).toMatchObject({ w: 1440, h: SCREEN_LIMITS.defaultH });
    // Its image, drawn at its first width or not at all, is never shown stretched: it is drawn again.
    const reread = await GET<Answer<Screen>>(app, `/api/v1/screens/${home.id}`, withAuth());
    expect(reread.json.data.image.drawing).toBe(true);
  });

  it("BRD-05: a screen renamed shows its new title everywhere, against the revision read", async () => {
    const { boardId, pageId } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const stale = await PATCH(
      app,
      `/api/v1/screens/${home.id}`,
      { title: "Accueil" },
      withAuth({ headers: { "if-match": '"9"' } }),
    );
    expect(stale.status).toBe(412);
    const renamed = await PATCH<Answer<Screen>>(
      app,
      `/api/v1/screens/${home.id}`,
      { title: "Accueil" },
      withAuth({ headers: { "if-match": `"${home.revision}"` } }),
    );
    expect(renamed.json.data.title).toBe("Accueil");
    expect((await readPage(pageId)).screens[0]?.title).toBe("Accueil");
  });

  it("BRD-05: a screen takes another path, unless another screen of the board holds it, and another page of its board, where it leaves its section", async () => {
    const { boardId, pageId } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    await write(boardId, "panier.html", { html: screenHtml("Panier") });
    const at = (revision: number) => withAuth({ headers: { "if-match": `"${revision}"` } });
    const taken = await PATCH(
      app,
      `/api/v1/screens/${home.id}`,
      { path: "panier.html" },
      at(home.revision),
    );
    expect(taken.status).toBe(409);
    expectFail(taken.json, "SCREEN_PATH_TAKEN");
    const nothing = await PATCH(app, `/api/v1/screens/${home.id}`, {}, at(home.revision));
    expect(nothing.status).toBe(400);
    const renamed = await PATCH<Answer<Screen>>(
      app,
      `/api/v1/screens/${home.id}`,
      { path: "accueil.html" },
      at(home.revision),
    );
    expect(renamed.json.data).toMatchObject({
      id: home.id,
      path: "accueil.html",
      title: home.title,
    });
    // Its old path is free again, and its content is read at the new one.
    expect((await GET(app, `/api/v1/boards/${boardId}/screens/home.html`, withAuth())).status).toBe(
      404,
    );
    expect(
      (await GET(app, `/api/v1/boards/${boardId}/screens/accueil.html`, withAuth())).status,
    ).toBe(200);
    // Another page of its board: it lands on the page itself, both pages' revisions raised.
    const second = (
      await POST<Answer<{ id: string }>>(
        app,
        `/api/v1/boards/${boardId}/pages`,
        { name: "Variantes", position: 1 },
        key(),
      )
    ).json.data;
    const first = (await readPage(pageId)).revision;
    const moved = await PATCH<Answer<Screen>>(
      app,
      `/api/v1/screens/${home.id}`,
      { pageId: second.id },
      at(renamed.json.data.revision),
    );
    expect(moved.json.data).toMatchObject({ pageId: second.id, x: home.x, y: home.y });
    expect((await readPage(pageId)).revision).toBeGreaterThan(first);
    expect((await readPage(second.id)).screens.map((screen) => screen.path)).toEqual([
      "accueil.html",
    ]);
    expect((await readPage(pageId)).screens.map((screen) => screen.path)).toEqual(["panier.html"]);
    // A page of another board, or none: refused, the screen where it was.
    const elsewhere = await PATCH(
      app,
      `/api/v1/screens/${home.id}`,
      { pageId: crypto.randomUUID() },
      at(moved.json.data.revision),
    );
    expect(elsewhere.status).toBe(404);
  });

  type Batch = Answer<{ revision: number; applied: number; skipped: unknown[] }>;
  const batch = (pageId: string, changes: unknown[]) =>
    POST<Batch>(app, `/api/v1/pages/${pageId}/changes`, { changes }, key());

  it("BRD-30: two moves of one screen from the same read: the first stays, the second is set aside; one made after seeing the first is saved", async () => {
    const { boardId, pageId } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const read = (await readPage(pageId)).revision;
    const first = await batch(pageId, [
      { op: "moveScreen", id: home.id, x: 100, y: 0, base: read },
    ]);
    expect(first.json.data).toMatchObject({ applied: 1, skipped: [] });
    const second = await batch(pageId, [
      { op: "moveScreen", id: home.id, x: 900, y: 900, base: read },
    ]);
    expect(second.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: home.id, reason: "changed", facet: "place" }],
    });
    expect((await readPage(pageId)).screens[0]).toMatchObject({ x: 100, y: 0 });
    // A move whose base is the other's revision: what one has seen, one may change.
    const seen = await batch(pageId, [
      { op: "moveScreen", id: home.id, x: 900, y: 900, base: first.json.data.revision },
    ]);
    expect(seen.json.data).toMatchObject({ applied: 1, skipped: [] });
    expect((await readPage(pageId)).screens[0]).toMatchObject({ x: 900, y: 900 });
  });

  it("BRD-34: an agent's write of a screen's content, then my move from the read before: both stay", async () => {
    const { boardId, pageId } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const read = (await readPage(pageId)).revision;
    await write(boardId, "home.html", { html: screenHtml("Accueil", "<p>v2</p>") });
    const mine = await batch(pageId, [
      { op: "moveScreen", id: home.id, x: 700, y: 50, base: read },
    ]);
    expect(mine.json.data).toMatchObject({ applied: 1, skipped: [] });
    const after = (await readPage(pageId)).screens[0];
    expect(after).toMatchObject({ x: 700, y: 50 });
    expect(Number((after as unknown as { version: number }).version)).toBeGreaterThan(1);
  });

  it("an agent created a screen in Z; my stale remove of Z: `changed`, Z and the screen stay", async () => {
    const { boardId, pageId, org } = await pomelo();
    const zoneId = await insertTestZone(org.id, pageId);
    const read = (await readPage(pageId)).revision;
    await write(boardId, "home.html", { html: screenHtml("Accueil"), parentId: zoneId });
    const mine = await batch(pageId, [
      { op: "remove", id: zoneId, base: { place: read, look: read } },
    ]);
    expect(mine.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: zoneId, reason: "changed", facet: "place" }],
    });
    const page = await readPage(pageId);
    expect(page.nodes.map((node) => node.id)).toEqual([zoneId]);
    expect(page.screens.map((screen) => screen.parentId)).toEqual([zoneId]);
  });

  it("ARC: a screen deleted waits in the archives, leaves its page and the bounds, and comes back", async () => {
    const { boardId, pageId } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const deleted = await DELETE(app, `/api/v1/screens/${home.id}`, removed);
    expect(deleted.status).toBe(204);
    expect((await readPage(pageId)).screens).toEqual([]);
    expect(
      (await GET<Answer<{ screens: number }>>(app, "/api/v1/organization/bounds", withAuth())).json
        .data.screens,
    ).toBe(0);
    const [entry] = await db
      .select()
      .from(archiveEntries)
      .where(eq(archiveEntries.subjectId, home.id));
    const restored = await POST(
      app,
      `/api/v1/archives/${entry?.id}/restore`,
      undefined,
      withAuth(),
    );
    expect(restored.status).toBe(200);
    expect((await readPage(pageId)).screens.map((screen) => screen.id)).toEqual([home.id]);
  });

  it("a zone deleted takes its screens with it, out of the bounds, and brings them back", async () => {
    const { boardId, pageId, org } = await pomelo();
    const zoneId = await insertTestZone(org.id, pageId);
    await write(boardId, "home.html", { html: screenHtml("Accueil"), parentId: zoneId });
    await write(boardId, "loose.html", { html: screenHtml("Libre") });
    await DELETE(app, `/api/v1/nodes/${zoneId}`, removed);
    expect((await readPage(pageId)).screens.map((screen) => screen.path)).toEqual(["loose.html"]);
    expect(
      (await GET<Answer<{ screens: number }>>(app, "/api/v1/organization/bounds", withAuth())).json
        .data.screens,
    ).toBe(1);
    const [entry] = await db
      .select()
      .from(archiveEntries)
      .where(eq(archiveEntries.subjectId, zoneId));
    await POST(app, `/api/v1/archives/${entry?.id}/restore`, undefined, withAuth());
    expect((await readPage(pageId)).screens).toHaveLength(2);
  });
});

describe("a long screen: its frame takes its content's height", () => {
  const L = BOARD_LAYOUT;
  const TOP = L.titleBand + L.nameBand;
  const ROW = SCREEN_LIMITS.defaultH + L.rowGap + L.nameBand;
  /** A page whose content is `height` tall, its margins none, and what else it holds. */
  const page = (height: number, style = "", body = "") =>
    `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}${style}</style></head><body>${body}<div style="height:${height}px;background:#e8e2d6"></div></body></html>`;
  const draw = (organizationId: string, screenId: string) =>
    runJobForTest(drawScreenImageJob, { organizationId, screenId }, attempt());
  const readScreen = async (id: string) =>
    (await GET<Answer<Screen>>(app, `/api/v1/screens/${id}`, withAuth())).json.data;
  const imageOf = async (boardId: string, path: string, size: "small" | "large") =>
    (
      await GET<Answer<{ url: string; width: number; warnings: string[] }>>(
        app,
        `/api/v1/boards/${boardId}/screens/${path}/image`,
        withAuth({ query: { size } }),
      )
    ).json.data;

  /** A section at the page's origin, in a zone, sized to one row of screens, as the seed sizes it. */
  async function section(organizationId: string, pageId: string) {
    const id = crypto.randomUUID();
    const zoneId = crypto.randomUUID();
    await db.insert(boardNodes).values([
      // A zone wide and tall enough that it never grows here.
      {
        id: zoneId,
        organizationId,
        pageId,
        kind: "zone",
        depth: 0,
        name: "Jeu",
        x: -128,
        y: -128,
        w: 9000,
        h: 20000,
      },
      {
        id,
        organizationId,
        pageId,
        kind: "section",
        parentId: zoneId,
        depth: 1,
        name: "Accueil",
        x: 0,
        y: 0,
        w: 2000,
        h: TOP + SCREEN_LIMITS.defaultH + L.sectionPadding,
      },
    ]);
    return id;
  }

  const batch = (pageId: string, changes: unknown[]) =>
    POST<Answer<{ applied: number; skipped: unknown[] }>>(
      app,
      `/api/v1/pages/${pageId}/changes`,
      { changes },
      key(),
    );

  it("BRD-32: a screen pushed by a reflow, then my move from the read before: applied; my stale resize of the section it grew too, overflowing as accepted", async () => {
    const { boardId, pageId, org } = await pomelo();
    const sectionId = await section(org.id, pageId);
    const tall = await write(boardId, "tall.html", { html: page(3000), parentId: sectionId });
    const below = await write(boardId, "below.html", {
      html: page(400),
      parentId: sectionId,
      x: L.sectionPadding,
      y: TOP + ROW,
    });
    const before = await readPage(pageId);
    const held = before.nodes.find((node) => node.id === sectionId) as unknown as {
      x: number;
      y: number;
      w: number;
      h: number;
    };
    // The reflow pushes the row below down and grows the section: no person's hand, no stamp.
    await draw(org.id, tall.json.data.id);
    const mine = await batch(pageId, [
      { op: "moveScreen", id: below.json.data.id, x: 1200, y: TOP, base: before.revision },
      { op: "resize", id: sectionId, ...held, base: before.revision },
    ]);
    expect(mine.json.data).toMatchObject({ applied: 2, skipped: [] });
    const after = await readPage(pageId);
    expect(after.screens.find((one) => one.id === below.json.data.id)).toMatchObject({
      x: 1200,
      y: TOP,
    });
    // The accepted cost: the section back to my height, the grown screen overflowing it.
    expect(after.nodes.find((node) => node.id === sectionId)).toMatchObject({ h: held.h });
  }, 60_000);

  it("BRD-32: a drawing changing a screen's height between my read and my resize: applied", async () => {
    const { boardId, pageId, org } = await pomelo();
    const made = await write(boardId, "long.html", { html: page(2000) });
    const read = (await readPage(pageId)).revision;
    await draw(org.id, made.json.data.id);
    expect((await readScreen(made.json.data.id)).h).toBe(2000);
    const mine = await batch(pageId, [
      { op: "resizeScreen", id: made.json.data.id, x: 0, y: 0, w: 500, h: 844, base: read },
    ]);
    expect(mine.json.data).toMatchObject({ applied: 1, skipped: [] });
  }, 60_000);

  it("a screen placed by its coordinates stands exactly there and moves nothing else: a layout brought in keeps its places", async () => {
    const { boardId, pageId } = await pomelo();
    const first = await write(boardId, "first.html", { html: page(400), x: 0, y: 0 });
    // Over the first one, and right under it: where a page making room would have pushed.
    const over = await write(boardId, "over.html", { html: page(400), x: 40, y: 40 });
    const under = await write(boardId, "under.html", { html: page(400), x: 0, y: 900 });
    const after = await readPage(pageId);
    const at = (id: string) => after.screens.find((one) => one.id === id);
    expect(at(first.json.data.id)).toMatchObject({ x: 0, y: 0 });
    expect(at(over.json.data.id)).toMatchObject({ x: 40, y: 40 });
    expect(at(under.json.data.id)).toMatchObject({ x: 0, y: 900 });
  }, 60_000);

  it("BRD-07: a 3,000 px page is drawn whole, its frame 3,000, the row below and its section moved", async () => {
    const { boardId, pageId, org } = await pomelo();
    const sectionId = await section(org.id, pageId);
    const tall = await write(boardId, "tall.html", { html: page(3000), parentId: sectionId });
    await write(boardId, "short.html", { html: page(400), parentId: sectionId });
    // Placed past its section's bottom: the section grows to hold it as it lands.
    const below = await write(boardId, "below.html", {
      html: page(400),
      parentId: sectionId,
      x: L.sectionPadding,
      y: TOP + ROW,
    });
    const placed = await readPage(pageId);
    const held = placed.nodes.find((node) => node.id === sectionId) as unknown as { h: number };
    expect(held.h).toBe(TOP + ROW + SCREEN_LIMITS.defaultH + L.sectionPadding);
    await draw(org.id, tall.json.data.id);
    const drawn = await readScreen(tall.json.data.id);
    expect(drawn.h).toBe(3000);
    const after = await readPage(pageId);
    const place = after.screens.find((one) => one.id === tall.json.data.id) as Place & {
      frameH: number;
    };
    expect(place).toMatchObject({ h: 3000, frameH: SCREEN_LIMITS.defaultH });
    expect(after.revision).toBeGreaterThan(placed.revision);
    // The row below keeps its gap under the tall screen; the short one beside stays.
    expect(after.screens.find((one) => one.id === below.json.data.id)?.y).toBe(
      TOP + 3000 + L.rowGap + L.nameBand,
    );
    expect(after.screens.find((one) => one.path === "short.html")?.y).toBe(TOP);
    const grown = after.nodes.find((node) => node.id === sectionId) as unknown as { h: number };
    expect(grown.h).toBe(TOP + 3000 + ROW + L.sectionPadding);
    // Its images are whole: their height to their width is the page's.
    for (const size of ["small", "large"] as const) {
      const image = await imageOf(boardId, "tall.html", size);
      const drawn = screenWebp((await serveScreensFile(image.url))?.body ?? new Uint8Array());
      expect(drawn.width).toBe(image.width);
      expect(drawn.height / drawn.width).toBeCloseTo(3000 / 390, 1);
    }
    // Drawn again, the same content changes nothing.
    await write(boardId, "tall.html", { html: page(3000) });
    const before = (await readScreen(tall.json.data.id)).revision;
    const pageBefore = (await readPage(pageId)).revision;
    await draw(org.id, tall.json.data.id);
    expect((await readScreen(tall.json.data.id)).revision).toBe(before);
    expect((await readPage(pageId)).revision).toBe(pageBefore);
  }, 60_000);

  it("gives back the page as it was once the long screen is rewritten short: 3,480 px, then 844", async () => {
    const { boardId, pageId, org } = await pomelo();
    const sectionId = await section(org.id, pageId);
    const landing = await write(boardId, "landing.html", { html: page(3480), parentId: sectionId });
    await write(boardId, "connexion.html", { html: page(400), parentId: sectionId });
    await write(boardId, "bienvenue.html", {
      html: page(400),
      parentId: sectionId,
      x: L.sectionPadding,
      y: TOP + ROW,
    });
    const boxes = async () => {
      const read = await readPage(pageId);
      return [...read.nodes, ...read.screens]
        .map((box) => {
          const { id, x, y, w, h } = box as unknown as {
            id: string;
            x: number;
            y: number;
            w: number;
            h: number;
          };
          return { id, x, y, w, h };
        })
        .sort((a, b) => a.id.localeCompare(b.id));
    };
    const before = await boxes();
    await draw(org.id, landing.json.data.id);
    expect((await readScreen(landing.json.data.id)).h).toBe(3480);
    await write(boardId, "landing.html", { html: page(400) });
    await draw(org.id, landing.json.data.id);
    expect(await boxes()).toEqual(before);
  }, 60_000);

  it("keeps a short page at its frame, holds a huge one at the longest a screen goes, and warns what it cannot draw whole", async () => {
    const { boardId, org } = await pomelo();
    const cases = {
      "short.html": page(300),
      "huge.html": page(SCREEN_LIMITS.maxSize + 1000),
      // A hero of the screen's height, a fixed tab bar: the bar cannot stand at the foot.
      "hero-tabs.html": page(
        2000,
        ".hero{height:100vh;background:#f7c873}nav{position:fixed;bottom:0;left:0;right:0;height:64px}",
        '<div class="hero"></div><nav>Onglets</nav>',
      ),
      "shell.html": `<!doctype html><html><head><style>html,body{margin:0;height:100%}main{height:100%;overflow-y:auto}</style></head><body><main><div style="height:3000px"></div></main></body></html>`,
      "body.html": page(2000, "body{min-height:100vh}"),
    };
    const ids: Record<string, string> = {};
    for (const [path, html] of Object.entries(cases)) {
      ids[path] = (await write(boardId, path, { html })).json.data.id;
      await draw(org.id, ids[path] as string);
    }
    const heights = Object.fromEntries(
      await Promise.all(
        Object.entries(ids).map(async ([path, id]) => [path, (await readScreen(id)).h] as const),
      ),
    );
    expect(heights).toMatchObject({
      "short.html": SCREEN_LIMITS.defaultH,
      "huge.html": SCREEN_LIMITS.maxSize,
      "shell.html": SCREEN_LIMITS.defaultH,
      "body.html": 2000,
    });
    for (const path of ["huge.html", "hero-tabs.html", "shell.html"]) {
      expect((await readScreen(ids[path] as string)).warnings).toHaveLength(1);
      expect((await imageOf(boardId, path, "small")).warnings).toHaveLength(1);
    }
    for (const path of ["short.html", "body.html"]) {
      expect((await readScreen(ids[path] as string)).warnings).toEqual([]);
    }
  }, 90_000);

  it("BRD-66: says what does not hold in a page, on its board and to the agent, until it is drawn without it", async () => {
    const { boardId, pageId, org, user } = await pomelo();
    const wide = '<div style="width:500px">Nos plats</div>';
    const cut =
      '<p style="width:60px;white-space:nowrap;overflow:hidden">Commander "maintenant"</p>';
    const made = await write(boardId, "a.html", { html: page(300, "", wide + cut) });
    const marks = async () =>
      (
        await Promise.all([
          GET<Answer<{ page: PageDTO }>>(
            app,
            `/api/v1/boards/${boardId}?page=${pageId}`,
            withAuth(),
          ),
          GET<Answer<PageDTO>>(app, `/api/v1/pages/${pageId}`, withAuth()),
        ])
      ).map(({ json: { data } }) => ("page" in data ? data.page : data).screens[0]?.faults);
    await draw(org.id, made.json.data.id);
    expect(await marks()).toEqual([
      ["too_wide", "text_unfit"],
      ["too_wide", "text_unfit"],
    ]);
    expect((await readScreen(made.json.data.id)).warnings).toEqual([
      '"Nos plats": wider than the frame, so the page scrolls sideways',
      "\"Commander 'maintenant'\": cut by its box, or out of it; let the box follow its text",
    ]);
    const told = async () => [
      ...(await marks()),
      (await readScreen(made.json.data.id)).warnings,
      ...(
        await Promise.all([
          GET<Answer<{ screens: { faults: unknown[] }[] }>>(
            app,
            `/api/v1/boards/${boardId}/outline`,
            withAuth(),
          ),
          GET<Answer<{ faults: unknown[] }>>(
            app,
            `/api/v1/boards/${boardId}/screens/a.html/image`,
            withAuth({ query: { size: "small" } }),
          ),
        ])
      ).map(({ json: { data } }) => ("screens" in data ? data.screens[0]?.faults : data.faults)),
    ];
    expect((await told()).map((all) => all?.length)).toEqual([2, 2, 2, 2, 2]);
    // Who may only look has nobody to ask: no read of the board says it.
    const viewer = await insertTestUser();
    await addTestMember(org.id, viewer.id, "viewer");
    await setTestUser(viewer, createTestSession(viewer.id, { activeOrganizationId: org.id }));
    expect(await told()).toEqual([[], [], [], [], []]);
    await setTestUser(user, createTestSession(user.id, { activeOrganizationId: org.id }));
    await write(boardId, "a.html", { html: page(300) });
    await draw(org.id, made.json.data.id);
    expect(await marks()).toEqual([[], []]);
  }, 60_000);

  it("draws a landing whose hero is the screen's height whole, its hero at the device's, with no warning", async () => {
    const { boardId, org } = await pomelo();
    const html = page(
      0,
      ".hero{height:100vh;background:#f7c873}section{height:400px}",
      '<div class="hero"></div><section>Un</section><section>Deux</section><section>Trois</section>',
    );
    const made = await write(boardId, "hero.html", { html });
    await draw(org.id, made.json.data.id);
    const drawn = await readScreen(made.json.data.id);
    // The hero at the device's 844, then three sections: nothing grows, nothing is cut.
    expect(drawn.h).toBe(SCREEN_LIMITS.defaultH + 3 * 400);
    expect(drawn.warnings).toEqual([]);
    const image = await imageOf(boardId, "hero.html", "large");
    const shown = screenWebp((await serveScreensFile(image.url))?.body ?? new Uint8Array());
    expect(shown.height / shown.width).toBeCloseTo((SCREEN_LIMITS.defaultH + 1200) / 390, 1);
    expect(image.warnings).toEqual([]);
  }, 60_000);

  it("BRD-05: a screen resized by its width keeps its height until drawn, then takes its content's at that width", async () => {
    const { boardId, pageId, org } = await pomelo();
    // As tall as its width allows: 2,000 at 390, 4,000 at 780.
    const html = page(0, "", '<div style="width:100%;aspect-ratio:390/2000"></div>');
    const made = await write(boardId, "ratio.html", { html });
    await draw(org.id, made.json.data.id);
    const drawn = await readScreen(made.json.data.id);
    expect(drawn.h).toBe(2000);
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          {
            op: "resizeScreen",
            id: drawn.id,
            x: drawn.x,
            y: drawn.y,
            w: 780,
            h: SCREEN_LIMITS.defaultH,
          },
        ],
      },
      key(),
    );
    expect(await readScreen(drawn.id)).toMatchObject({ w: 780, h: 2000 });
    // A drawing and a person's batch on the same page at once: both land, one after the other.
    const other = await write(boardId, "other.html", { html: page(300) });
    await Promise.all([
      draw(org.id, drawn.id),
      POST(
        app,
        `/api/v1/pages/${pageId}/changes`,
        { changes: [{ op: "moveScreen", id: other.json.data.id, x: 5000, y: 96 }] },
        key(),
      ),
    ]);
    expect(await readScreen(drawn.id)).toMatchObject({ w: 780, h: 4000 });
    expect((await readScreen(other.json.data.id)).x).toBe(5000);
  }, 60_000);
});

describe("a board's images (BRD-06)", () => {
  it("BRD-06: an image sent sits on the page as an object, at a signed address of the screens' origin", async () => {
    const { boardId, pageId } = await pomelo();
    const sent = await POST<Answer<{ fileKey: string; url: string }>>(
      app,
      `/api/v1/boards/${boardId}/files`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      key(),
    );
    expect(sent.status).toBe(201);
    const id = crypto.randomUUID();
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          {
            op: "create",
            id,
            kind: "object",
            x: 0,
            y: 0,
            w: 100,
            h: 100,
            object: { kind: "image", fileKey: sent.json.data.fileKey },
          },
        ],
      },
      key(),
    );
    const node = (await readPage(pageId)).nodes.find((one) => one.id === id);
    expect(node?.object).toMatchObject({ kind: "image", fileKey: sent.json.data.fileKey });
    const url = node?.object?.url ?? "";
    expect(url).toStartWith("http://localhost:3003/b/");
    expect((await served(url))?.headers["Content-Type"]).toBe("image/png");
  });

  it("refuses an SVG or an HTML page sent as a board's image, by what its bytes are", async () => {
    const { boardId } = await pomelo();
    for (const [mediaType, data] of [
      ["image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
      ["image/png", "<html><body>hi</body></html>"],
    ] as const) {
      const answer = await POST(
        app,
        `/api/v1/boards/${boardId}/files`,
        { mediaType, data: base64(data) },
        key(),
      );
      expect(answer.status).toBe(415);
      expectFail(answer.json, "FILE_TYPE_REFUSED");
    }
  });
});

describe("the beta's bounds", () => {
  const fill = fillScreens;

  it("takes a screen just under the bound, refuses one at it with both figures, and reads the bounds", async () => {
    const { boardId, pageId, org } = await pomelo();
    await fill(org.id, boardId, pageId, SCREEN_LIMITS.boundScreens - 1, 0);
    const last = await write(boardId, "last.html", { html: screenHtml("Dernier") });
    expect(last.status).toBe(200);
    const past = await write(boardId, "past.html", { html: screenHtml("De trop") });
    expect(past.status).toBe(403);
    expectFail(past.json, "ORGANIZATION_BOUNDS_REACHED");
    expect(past.json.detail).toContain(
      `${SCREEN_LIMITS.boundScreens} of ${SCREEN_LIMITS.boundScreens} screens`,
    );
    // A rewrite adds no screen.
    expect((await write(boardId, "last.html", { html: screenHtml("Dernier v2") })).status).toBe(
      200,
    );
    const bounds = await GET<Answer<Record<string, unknown>>>(
      app,
      "/api/v1/organization/bounds",
      withAuth(),
    );
    expect(bounds.json.data).toMatchObject({
      screens: SCREEN_LIMITS.boundScreens,
      limitScreens: 5000,
      limitBytes: 5 * 1024 ** 3,
      unbounded: false,
    });
  }, 60_000);

  it("MEM-15: names whom to call where the deployment has one, in the bounds and in the refusal", async () => {
    const { boardId, pageId, org } = await pomelo();
    const read = async () =>
      (await GET<Answer<BoundsDTO>>(app, "/api/v1/organization/bounds", withAuth())).json.data;
    expect((await read()).phone).toBeNull();
    await fill(org.id, boardId, pageId, SCREEN_LIMITS.boundScreens, 0);
    env.BOUNDS_PHONE = "+41 00 000 00 00";
    try {
      expect((await read()).phone).toBe("+41 00 000 00 00");
      const past = await write(boardId, "past.html", { html: screenHtml("De trop") });
      expect(past.json.detail).toContain("For more room, call +41 00 000 00 00.");
    } finally {
      env.BOUNDS_PHONE = undefined;
    }
    const unnamed = await write(boardId, "past.html", { html: screenHtml("De trop") });
    expect(unnamed.json.detail).not.toContain("call");
  }, 60_000);

  it("counts every file's bytes: an asset past 5 GB is refused", async () => {
    const { boardId, pageId, projectId, org } = await pomelo();
    await fill(org.id, boardId, pageId, 1, SCREEN_LIMITS.boundBytes - 10);
    const answer = await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      agentKey(),
    );
    expect(answer.status).toBe(403);
    expectFail(answer.json, "ORGANIZATION_BOUNDS_REACHED");
  });

  it("frees an organization whose owner is a platform admin", async () => {
    const { user, org } = await signInMember("owner", { person: { role: "admin" } });
    const { boardId, pageId, projectId } = await maquettesOf(org.id);
    await linkOf(user.id, org.id, projectId);
    await fill(org.id, boardId, pageId, SCREEN_LIMITS.boundScreens, 0);
    expect((await write(boardId, "more.html", { html: screenHtml("Encore") })).status).toBe(200);
    const bounds = await GET<Answer<{ unbounded: boolean }>>(
      app,
      "/api/v1/organization/bounds",
      withAuth(),
    );
    expect(bounds.json.data.unbounded).toBe(true);
  }, 60_000);

  it("refuses a restore that would pass the bounds: nothing comes back", async () => {
    const { boardId, pageId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    await DELETE(app, `/api/v1/screens/${home.id}`, removed);
    await fill(org.id, boardId, pageId, SCREEN_LIMITS.boundScreens, 0);
    const [entry] = await db
      .select()
      .from(archiveEntries)
      .where(eq(archiveEntries.subjectId, home.id));
    const restored = await POST(
      app,
      `/api/v1/archives/${entry?.id}/restore`,
      undefined,
      withAuth(),
    );
    expect(restored.status).toBe(403);
    expectFail(restored.json, "ORGANIZATION_BOUNDS_REACHED");
    const [row] = await db
      .select({ archivedAt: screens.archivedAt })
      .from(screens)
      .where(eq(screens.id, home.id));
    expect(row?.archivedAt).not.toBeNull();
  }, 60_000);
});

describe("versions hold their files", () => {
  it("keeps a file a named version holds after its screen's purge, until the version lets it go", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const [row] = await db
      .select({ fileKey: screens.fileKey })
      .from(screens)
      .where(eq(screens.id, home.id));
    const fileKey = row?.fileKey as ObjectKey;
    const grant = grantAccess(org.id, "job-payload");
    const versionId = crypto.randomUUID();
    await withTransaction((tx) => holdFiles(grant, versionId, [fileKey], tx));
    await DELETE(app, `/api/v1/screens/${home.id}`, removed);
    const [entry] = await db
      .select()
      .from(archiveEntries)
      .where(eq(archiveEntries.subjectId, home.id));
    expect((await DELETE(app, `/api/v1/archives/${entry?.id}`, removed)).status).toBe(204);
    expect(await db.select().from(screens)).toHaveLength(0);
    // The agent's pass, over at the person's delete, is a version too and holds the file (AGT-09):
    // this version's hold is read apart from it.
    const holders = async () =>
      (await db.select().from(screenFileRefs).where(eq(screenFileRefs.fileKey, fileKey)))
        .map((ref) => ref.versionId)
        .filter((id) => id === versionId);
    expect(await holders()).toEqual([versionId]);
    await withTransaction((tx) => releaseFiles(grant, versionId, tx));
    expect(await holders()).toEqual([]);
  });
});

describe("a page's far view", () => {
  it("lays every screen's thumbnail out in one picture, and names each screen's place in it until it is drawn again", async () => {
    const { boardId, pageId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const cart = (await write(boardId, "cart.html", { html: screenHtml("Panier") })).json.data;
    const draw = (screenId: string) =>
      runJobForTest(drawScreenImageJob, { organizationId: org.id, screenId }, attempt());
    await draw(home.id);
    await draw(cart.id);
    type Far = { url: string; x: number; y: number; w: number; h: number } | null;
    const fars = async () =>
      new Map(
        ((await readPage(pageId)).screens as (Place & { far: Far })[]).map((screen) => [
          screen.id,
          screen.far,
        ]),
      );
    // None drawn yet: each screen is read from its own thumbnail.
    expect([...(await fars()).values()]).toEqual([null, null]);
    await runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    const first = await fars();
    const [atHome, atCart] = [first.get(home.id), first.get(cart.id)];
    if (!atHome || !atCart) throw new Error("the far view names no place for a screen it shows");
    // One picture for the page, a WebP, each screen at its own place in it, no wider than its thumbnail.
    expect(atCart.url).toBe(atHome.url);
    const picture = await served(atHome.url);
    expect(picture?.headers["Content-Type"]).toBe("image/webp");
    for (const far of [atHome, atCart]) {
      expect(far.w).toBeGreaterThan(0);
      expect(far.w).toBeLessThanOrEqual(SCREEN_LIMITS.thumbWidth);
    }
    expect([atHome.x, atHome.y]).not.toEqual([atCart.x, atCart.y]);
    // At another drawing's address, nothing: a place is read in the drawing it was laid out for.
    expect(await served(atHome.url.replace(/v=\d+/, "v=1"))).toBeNull();
    // A screen drawn again is read from its own thumbnail until the page's far view is too; the
    // other keeps its place.
    await write(boardId, "cart.html", { html: screenHtml("Panier, encore") });
    await draw(cart.id);
    const stale = await fars();
    expect([stale.get(home.id), stale.get(cart.id)]).toEqual([atHome, null]);
    await runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    const again = await fars();
    expect(again.get(cart.id)?.url).not.toBe(atHome.url);
    expect(again.get(home.id)?.url).toBe(again.get(cart.id)?.url);
  }, 60_000);
});

describe("a screen's images, lossless WebPs", () => {
  it("draws a screen as a lossless WebP that shows its PNG pixel for pixel, one drawn before encoded so too", async () => {
    // A gradient, small type and a hairline: what a lossy encoding smears.
    const page = {
      url: "https://picture.invalid/",
      serve: async () =>
        text(
          '<!doctype html><html><body style="margin:0;background:linear-gradient(90deg,#f06,#48f)"><p style="font:13px/1.2 system-ui;color:#123">Bonjour, écran</p><div style="width:120px;height:1px;background:#000"></div></body></html>',
        ),
      width: 320,
    };
    const png = await drawPng({ ...page, height: 200, scale: 2 });
    expect(pngWidth(png)).toBe(640);
    const [encoded = new Uint8Array()] = await losslessWebp([png]);
    const {
      images: [drawn = new Uint8Array()],
    } = await drawMeasured({ ...page, floor: 200, max: 200, scaleFor: () => 2 });
    for (const webp of [encoded, drawn]) {
      expect(screenWebp(webp)).toEqual({ width: pngWidth(png), height: pngHeight(png) });
      expect(await differing(png, webp)).toBe(0);
    }
    // Anything but a PNG is refused, never guessed.
    await expect(losslessWebp([new TextEncoder().encode("<html></html>")])).rejects.toThrow(
      "Not a PNG",
    );
  }, 60_000);

  /** How many channels of a PNG's pixels a WebP shows otherwise. */
  const differing = (png: Uint8Array, webp: Uint8Array) =>
    inPixels<number>(
      { "/a.png": { type: "image/png", body: png }, "/b.webp": { type: "image/webp", body: webp } },
      `const [a, b] = [(await pixels("/a.png")).data, (await pixels("/b.webp")).data];
      if (a.length !== b.length) return -1;
      let differing = 0;
      for (let at = 0; at < a.length; at++) if (a[at] !== b[at]) differing++;
      return differing;`,
    );

  it("encodes again the PNGs a release before left, the same drawing: its time, its address's version and its place in the far view do not move", async () => {
    // An address holds for a half hour of the clock: its turn, here, would read as a new version.
    setSystemTime(new Date());
    const { boardId, pageId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const grant = grantAccess(org.id, "job-payload");
    const pictures = () =>
      runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: home.id },
      attempt(),
    );
    await pictures();
    type Shown = Place & {
      thumbUrl: string | null;
      largeUrl: string | null;
      imageAt: string | null;
      far: { url: string } | null;
    };
    const shown = async () => (await readPage(pageId)).screens[0] as Shown;
    const look = async () =>
      (
        await GET<Answer<{ mediaType: string | null; url: string }>>(
          app,
          `/api/v1/boards/${boardId}/screens/home.html/image`,
          withAuth(),
        )
      ).json.data;
    const drawn = await shown();
    expect(drawn.imageUrl).toContain("/small.webp?v=");
    expect(drawn.far).not.toBeNull();

    // A PNG of ours, the board's own preview, stands in for what the release before stored.
    const preview = await GET<Answer<{ url: string }>>(
      app,
      `/api/v1/boards/${boardId}/preview`,
      withAuth(),
    );
    const png = (await serveScreensFile(preview.json.data.url))?.body ?? new Uint8Array();
    const asPng = async () => {
      const keys: ObjectKey[] = [];
      for (let size = 0; size < 3; size++)
        keys.push((await storeFile(grant, "screens.image", png, "image/png")).key);
      return { imageKey: keys[0], imageLargeKey: keys[1], imageThumbKey: keys[2] };
    };

    // 1. A drawing made before this release: PNGs, and no word of WebPs on its row.
    await db
      .update(screens)
      .set({ ...(await asPng()), imageWebpAt: null })
      .where(eq(screens.id, home.id));
    const before = await shown();
    expect(before.imageUrl).toBe(drawn.imageUrl?.replace("small.webp", "small.png") ?? null);
    expect((await served(before.imageUrl ?? ""))?.headers["Content-Type"]).toBe("image/png");
    expect((await look()).mediaType).toBe("image/png");
    expect((await look()).url).toContain("/small.png?v=");
    // The page read with it asked for the board's pictures, whose job encodes it again.
    await pictures();
    const after = await shown();
    // The same drawing: its time, its addresses' version, its place in the far view.
    expect(after.imageUrl).toBe(drawn.imageUrl);
    expect([after.thumbUrl, after.largeUrl]).toEqual([drawn.thumbUrl, drawn.largeUrl]);
    expect(after.imageAt).toBe(drawn.imageAt);
    expect(after.far).toEqual(drawn.far);
    for (const address of [after.imageUrl, after.thumbUrl, after.largeUrl]) {
      const answer = await served(address ?? "");
      expect(answer?.headers["Content-Type"]).toBe("image/webp");
      // The pixels the PNG held, at its size.
      expect(screenWebp(answer?.body ?? new Uint8Array())).toEqual({
        width: pngWidth(png),
        height: pngHeight(png),
      });
    }
    expect(await look()).toMatchObject({ mediaType: "image/webp" });
    expect((await look()).url).toContain("/small.webp?v=");
    // An address made before it was encoded still answers, with what is held now.
    expect((await served(before.imageUrl ?? ""))?.headers["Content-Type"]).toBe("image/webp");
    // Nothing is left to encode: another run stores no file.
    const held = await db
      .select({ key: screens.imageKey })
      .from(screens)
      .where(eq(screens.id, home.id));
    await pictures();
    expect(
      await db.select({ key: screens.imageKey }).from(screens).where(eq(screens.id, home.id)),
    ).toEqual(held);

    // 2. The release before, still running beside this one or put back, draws the screen again:
    // it records its PNGs and its drawing's time, and knows nothing of the column that says WebP.
    await db
      .update(screens)
      .set({ ...(await asPng()), imageDrawnAt: sql`now()` })
      .where(eq(screens.id, home.id));
    const again = await shown();
    expect(again.imageUrl).toContain("/small.png?v=");
    expect(again.imageAt).not.toBe(drawn.imageAt);
    expect((await look()).mediaType).toBe("image/png");
    await pictures();
    expect((await shown()).imageUrl).toBe(
      again.imageUrl?.replace("small.png", "small.webp") ?? null,
    );
    expect((await look()).mediaType).toBe("image/webp");
  }, 120_000);
});

describe("a wide screen's sharp image", () => {
  type Shown = Place & { largeUrl: string | null; sharpUrl: string | null; imageAt: string | null };
  const noDrawings = () =>
    db.execute(
      sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
    );
  const sizeOf = async (url: string | null) =>
    screenWebp((await served(url ?? ""))?.body ?? new Uint8Array());

  async function drawn(size: { w: number; h: number }, html = screenHtml("Accueil")) {
    const { boardId, pageId, org } = await pomelo();
    const { id } = (await write(boardId, "home.html", { html, ...size })).json.data;
    await runJobForTest(drawScreenImageJob, { organizationId: org.id, screenId: id }, attempt());
    const shown = async () => (await readPage(pageId)).screens[0] as Shown;
    return { boardId, pageId, org, id, shown };
  }

  it("is drawn with the others at twice its width, and never for a phone's", async () => {
    const { shown } = await drawn({ w: 1440, h: 900 });
    const wide = await shown();
    expect(wide.sharpUrl).toContain("/sharp.webp?v=");
    expect(await sizeOf(wide.sharpUrl)).toEqual({ width: 2880, height: 1800 });
    expect((await sizeOf(wide.largeUrl)).width).toBe(1280);
    const phone = await drawn({ w: 390, h: 844 });
    expect((await phone.shown()).sharpUrl).toBeNull();
  }, 60_000);

  it("is narrower on a long page, the page whole within its bound", async () => {
    const tall = '<!doctype html><html><body style="margin:0"><div style="height:6000px">';
    const { shown } = await drawn({ w: 1440, h: 900 }, tall);
    const { h, sharpUrl } = (await shown()) as Shown & { h: number };
    expect(h).toBe(6000);
    const { width, height } = await sizeOf(sharpUrl);
    expect(width).toBeGreaterThan(1280);
    expect(width).toBeLessThan(2880);
    expect(Math.abs(height / width - 6000 / 1440)).toBeLessThan(0.01);
    // A pixel a side, rounded up.
    expect(width * height).toBeLessThanOrEqual(SCREEN_LIMITS.sharpPixels + width + height);
  }, 60_000);

  it("is made alone for a drawing that has none, and nothing is announced", async () => {
    const { boardId, pageId, org, id, shown } = await drawn({ w: 1440, h: 900 });
    const before = await shown();
    const pictures = () =>
      runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    const rowOf = async () => {
      const [row] = await db.select().from(screens).where(eq(screens.id, id));
      if (!row) throw new Error("the screen is gone");
      const { imageSharpKey, imageSharpAt, ...rest } = row;
      return { imageSharpKey, imageSharpAt, rest };
    };
    // As the release before left it.
    await db
      .update(screens)
      .set({ imageSharpKey: null, imageSharpAt: null })
      .where(eq(screens.id, id));
    expect((await shown()).sharpUrl).toBeNull();
    // Behind a drawing someone waits for: the write's own still stands in the queue.
    await pictures();
    expect((await rowOf()).imageSharpKey).toBeNull();
    await noDrawings();
    const was = await rowOf();
    const { revision } = await readPage(pageId);
    const entries = (await db.select().from(auditLog)).length;
    await pictures();
    const now = await rowOf();
    expect(now.rest).toEqual(was.rest);
    expect(now.imageSharpAt).toEqual(now.rest.imageDrawnAt);
    expect((await readPage(pageId)).revision).toBe(revision);
    expect(await db.select().from(auditLog)).toHaveLength(entries);
    const after = await shown();
    expect(after).toMatchObject({ imageAt: before.imageAt, largeUrl: before.largeUrl });
    expect(await sizeOf(after.sharpUrl)).toEqual({ width: 2880, height: 1800 });
    // Nothing is left to make: another run stores no file.
    await pictures();
    expect((await rowOf()).imageSharpKey).toBe(now.imageSharpKey);
    // A drawing recorded by the release before leaves this one behind: it is not shown over it.
    await db.update(screens).set({ imageDrawnAt: sql`now()` }).where(eq(screens.id, id));
    expect((await shown()).sharpUrl).toBeNull();
  }, 60_000);
});

describe("a page's far view, level by level", () => {
  it("draws the tiles its screens lie on, names those that show the page as it stands, and draws again the ones a screen left or reached", async () => {
    const { boardId, pageId, org } = await pomelo();
    // Far apart, so the page's one picture is coarse and finer levels are worth drawing.
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil"), x: 0, y: 0 }))
      .json.data;
    const cart = (
      await write(boardId, "cart.html", { html: screenHtml("Panier"), x: 100_000, y: 0 })
    ).json.data;
    const draw = (screenId: string) =>
      runJobForTest(drawScreenImageJob, { organizationId: org.id, screenId }, attempt());
    await draw(home.id);
    await draw(cart.id);
    const far = async () =>
      (
        (await readPage(pageId)) as Page & {
          far: { tiles: string; drawn: Record<string, number> } | null;
        }
      ).far;
    expect(await far()).toBeNull();
    await runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    const first = await far();
    if (!first) throw new Error("the page names no far view once it is drawn");
    // Three levels finer than the one picture, each screen on a tile of its own at each.
    const names = Object.keys(first.drawn).sort();
    expect(names.map((name) => name.split("/")[0])).toEqual(["0", "0", "1", "1", "2", "2"]);
    expect(names).toContain(farTileName(0, 0, 0));
    const tile = `${first.tiles}/${farTileName(0, 0, 0)}.webp`;
    const picture = await served(`${tile}?v=${first.drawn[farTileName(0, 0, 0)]}`);
    expect(picture?.headers["Content-Type"]).toBe("image/webp");
    // At another drawing's address, nothing: a screen's place is read in the drawing it names.
    expect(await served(`${tile}?v=1`)).toBeNull();
    // A screen drawn again: the tiles it lies on are no longer named, the other screen's are.
    await write(boardId, "cart.html", { html: screenHtml("Panier, encore"), x: 100_000, y: 0 });
    await draw(cart.id);
    await runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    const again = await far();
    expect(Object.keys(again?.drawn ?? {}).sort()).toEqual(names);
    // Its own tiles were drawn again, the other screen's left as they were.
    expect(again?.drawn[farTileName(0, 0, 0)]).toBe(first.drawn[farTileName(0, 0, 0)]);
    const moved = names.filter((name) => again?.drawn[name] !== first.drawn[name]);
    expect(moved).toHaveLength(3);
  }, 60_000);

  it("is recorded beside a write that holds the board then its page, with no deadlock", async () => {
    const { boardId, pageId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: home.id },
      attempt(),
    );
    const grant = grantAccess(org.id, "job-payload");
    const owed = await whileLocked(
      (tx) => tx`select id from board where id = ${boardId} for update`,
      () => drawPageSheets(grant, boardId),
      {
        waiters: 1,
        meanwhile: (tx) => tx`select id from board_page where id = ${pageId} for update`,
      },
    );
    expect(owed).toBe(false);
    expect((await sheetsOfPages(grant, [pageId])).map((sheet) => sheet.pageId)).toEqual([pageId]);
  }, 60_000);
});

describe("a board's preview (PRJ-08)", () => {
  /** The colours of a PNG at some of its points, `#rrggbb`. */
  const coloursAt = (png: Uint8Array, points: readonly (readonly number[])[]) =>
    inPixels<string[]>(
      { "/a.png": { type: "image/png", body: png } },
      `const { data, width } = await pixels("/a.png");
      return ${JSON.stringify(points)}.map(([x, y]) =>
        "#" + [0, 1, 2].map((at) => data[(y * width + x) * 4 + at].toString(16).padStart(2, "0")).join(""));`,
    );

  it("PRJ-08: draws the board's first page into its preview, which its card names", async () => {
    const { boardId, projectId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    expect((await GET(app, `/api/v1/boards/${boardId}/preview`, withAuth())).status).toBe(404);
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: home.id },
      attempt(),
    );
    await runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    const preview = await GET<Answer<{ url: string }>>(
      app,
      `/api/v1/boards/${boardId}/preview`,
      withAuth(),
    );
    expect(
      pngWidth((await serveScreensFile(preview.json.data.url))?.body ?? new Uint8Array()),
    ).toBe(640);
    // Written since, and not drawn yet: no picture of it to show.
    await write(boardId, "cart.html", { html: screenHtml("Panier") });
    const cards = await GET<Answer<BoardCardDTO[]>>(
      app,
      `/api/v1/projects/${projectId}/boards`,
      withAuth(),
    );
    const [card] = cards.json.data;
    expect(card?.figures.screens).toBe(2);
    expect(card?.previewUrl).toStartWith("http://localhost:3003/b/");
    expect(card?.covers).toEqual([{ url: expect.any(String), w: home.w, h: expect.any(Number) }]);
    const cover = await serveScreensFile(card?.covers?.[0]?.url ?? "");
    expect(cover?.body.byteLength ?? 0).toBeGreaterThan(0);
  }, 60_000);

  it("PRJ-08: its ground, its zones and its sections are the colours the board draws them in", async () => {
    const { boardId, pageId, org } = await pomelo();
    const [plain, inside, worn] = [1, 2, 3].map(() => crypto.randomUUID());
    const place = (x: number, y: number, side: number) => ({ x, y, w: side, h: side });
    const made = await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          { op: "create", id: plain, kind: "zone", ...place(0, 0, 400) },
          { op: "create", id: inside, kind: "section", parentId: plain, ...place(50, 50, 100) },
          { op: "create", id: worn, kind: "zone", color: "#ff0000", ...place(600, 0, 400) },
        ],
      },
      key(),
    );
    expect(made.status).toBe(200);
    await runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    const { json } = await GET<Answer<{ url: string }>>(
      app,
      `/api/v1/boards/${boardId}/preview`,
      withAuth(),
    );
    const png = (await serveScreensFile(json.data.url))?.body ?? new Uint8Array();
    const theme = themeTokens(await read("apps/web/src/app/globals.css"), ":root");
    const token = (name: string) => hexOf(theme.get(name) ?? "");
    // The page, 1,000 wide, is drawn 640 wide with 48 of air on each side.
    const at = (x: number, y: number) => [x, y].map((one) => Math.round(((one + 48) * 640) / 1096));
    expect(
      await coloursAt(png, [at(-24, 200), at(500, 200), at(300, 200), at(100, 100), at(800, 200)]),
    ).toEqual([
      token("backdrop"),
      token("backdrop"),
      token("board-level-1"),
      token("board-level-2"),
      // Red at 12 % over the white of its level.
      "#ffe0e0",
    ]);
  }, 60_000);

  it("PRJ-08: the board as its editor's browser shows it, sent, is its preview until the board changes after it", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const draw = async () => {
      await runJobForTest(
        drawScreenImageJob,
        { organizationId: org.id, screenId: home.id },
        attempt(),
      );
      await runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    };
    await draw();
    const shown = async () => {
      const preview = await GET<Answer<{ url: string }>>(
        app,
        `/api/v1/boards/${boardId}/preview`,
        withAuth(),
      );
      return serveScreensFile(preview.json.data.url);
    };
    expect(pngWidth((await shown())?.body ?? new Uint8Array())).toBe(640);

    // What a browser's canvas encodes: a WebP, known by its first bytes.
    const webp = new TextEncoder().encode("RIFF\u0004\u0000\u0000\u0000WEBP");
    const sent = await PUT<Answer<{ url: string; drawnAt: string }>>(
      app,
      `/api/v1/boards/${boardId}/preview`,
      { mediaType: "image/webp", data: base64(webp) },
      key(),
    );
    expect(sent.status).toBe(200);
    // The capture itself is served, as the picture it is.
    const captured = await serveScreensFile(sent.json.data.url);
    expect(captured?.headers["Content-Type"]).toBe("image/webp");
    expect(captured?.body.byteLength).toBe(webp.byteLength);
    // Nothing changed since: the drawing asked by an earlier write leaves the capture in place.
    await runJobForTest(drawBoardPreviewJob, { organizationId: org.id, boardId }, attempt());
    expect((await shown())?.body.byteLength).toBe(webp.byteLength);
    // Its agent writes the screen again with no one on the board: the preview is drawn again.
    await write(boardId, "home.html", { html: screenHtml("Accueil, de nouveau") });
    await draw();
    expect(pngWidth((await shown())?.body ?? new Uint8Array())).toBe(640);
  }, 60_000);

  it("PRJ-08: a capture is a picture within its bound, sent by who may edit the board", async () => {
    const { boardId } = await pomelo();
    const path = `/api/v1/boards/${boardId}/preview`;
    const page = await PUT(
      app,
      path,
      { mediaType: "image/png", data: base64(new TextEncoder().encode("<html></html>")) },
      key(),
    );
    expect(page.status).toBe(415);
    expectFail(page.json, "FILE_TYPE_REFUSED");
    const heavy = new Uint8Array(SCREEN_LIMITS.previewBytes + 1);
    heavy.set(ONE_PIXEL_PNG);
    const big = await PUT(app, path, { mediaType: "image/png", data: base64(heavy) }, key());
    expect(big.status).toBe(413);
    expectFail(big.json, "FILE_TOO_LARGE");
    expect((await GET(app, path, withAuth())).status).toBe(404);

    clearTestUser();
    const viewer = await pomelo("viewer");
    const refused = await PUT(
      app,
      `/api/v1/boards/${viewer.boardId}/preview`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      key(),
    );
    expect(refused.status).toBe(403);
  });
});

describe("a project's asset taken for a board (BRD-06)", () => {
  it("is copied from the board's own project alone, never by the name another project holds", async () => {
    const { boardId, org, user } = await pomelo();
    const other = await maquettesOf(org.id);
    await linkOf(user.id, org.id, other.projectId);
    const named = await PUT(
      app,
      `/api/v1/projects/${other.projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      agentKey(),
    );
    expect(named.status).toBe(200);
    const take = (id: string) =>
      POST<Answer<{ fileKey: string; mediaType: string; size: object }> & { issues: object[] }>(
        app,
        `/api/v1/boards/${id}/files`,
        { asset: "logo.png" },
        key(),
      );
    const refused = await take(boardId);
    expect(refused.status).toBe(400);
    expect(refused.json.issues).toMatchObject([{ pointer: "/asset" }]);
    expect((await take(other.boardId)).json.data).toMatchObject({
      mediaType: "image/png",
      size: { w: 1, h: 1 },
    });
    // The bytes or the name, never both.
    const both = { asset: "logo.png", mediaType: "image/png", data: base64(ONE_PIXEL_PNG) };
    expect((await POST(app, `/api/v1/boards/${other.boardId}/files`, both, key())).status).toBe(
      400,
    );
  });
});

describe("a section's image", () => {
  it("draws a section's screens as on its page, served under its own board's address alone", async () => {
    const { boardId, pageId, projectId, org } = await pomelo();
    const zoneId = await insertTestZone(org.id, pageId);
    const home = (
      await write(boardId, "home.html", { html: screenHtml("Accueil"), parentId: zoneId })
    ).json.data;
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: home.id },
      attempt(),
    );
    const image = `/api/v1/boards/${boardId}/sections/${zoneId}/image`;
    expect((await GET<Answer<{ status: string }>>(app, image, withAuth())).json.data.status).toBe(
      "drawing",
    );
    await runJobForTest(drawSectionImageJob, { organizationId: org.id, nodeId: zoneId }, attempt());
    const ready = await GET<Answer<{ status: string; url: string; width: number }>>(
      app,
      image,
      withAuth(),
    );
    // A section's image stays a PNG, and says so.
    expect(ready.json.data).toMatchObject({
      status: "ready",
      width: 1280,
      data: null,
      mediaType: "image/png",
    });
    const embedded = await GET<Answer<{ data: string }>>(
      app,
      image,
      withAuth({ query: { embed: "true" } }),
    );
    const png = Uint8Array.from(Buffer.from(embedded.json.data.data, "base64"));
    expect(pngWidth(png)).toBe(1280);
    expect((await serveScreensFile(ready.json.data.url))?.body).toEqual(png);
    // Another board of the organization holds no such section: its address serves nothing of it.
    const other = await POST<Answer<{ id: string }>>(
      app,
      `/api/v1/projects/${projectId}/boards`,
      { name: "Site vitrine" },
      withAuth(),
    );
    const elsewhere = (await write(other.json.data.id, "x.html", { html: screenHtml("x") })).json
      .data.url;
    const forged = elsewhere.replace(/x\.html(\?.*)?$/, `sections/${zoneId}.png`);
    expect(await serveScreensFile(forged)).toBeNull();
  }, 60_000);

  it("draws what is drawn over it, and is owed again once a word of it changes", async () => {
    const { boardId, pageId, org } = await pomelo();
    const [zoneId, noteId, farId] = [1, 2, 3].map(() => crypto.randomUUID());
    const batch = (changes: unknown[]) =>
      POST(app, `/api/v1/pages/${pageId}/changes`, { changes }, key());
    const words = (id: string | undefined, text: string, x: number) => ({
      op: "create",
      id,
      kind: "object",
      object: { kind: "note", text },
      x,
      y: 40,
      w: 200,
      h: 25,
    });
    await batch([
      { op: "create", id: zoneId, kind: "zone", x: 0, y: 0, w: 800, h: 400 },
      words(noteId, "À revoir", 40),
      words(farId, "Ailleurs", 5000),
    ]);
    const status = async () =>
      (
        await GET<Answer<{ status: string }>>(
          app,
          `/api/v1/boards/${boardId}/sections/${zoneId}/image`,
          withAuth(),
        )
      ).json.data.status;
    const drawn = () =>
      runJobForTest(
        drawSectionImageJob,
        { organizationId: org.id, nodeId: zoneId ?? "" },
        attempt(),
      );
    await drawn();
    expect(await status()).toBe("ready");
    const redraw = (id: string | undefined, text: string) =>
      batch([{ op: "redraw", id, object: { kind: "note", text } }]);
    await redraw(farId, "Toujours ailleurs");
    expect(await status()).toBe("ready");
    await redraw(noteId, "Revu");
    expect(await status()).toBe("drawing");
    await drawn();
    expect(await status()).toBe("ready");
  }, 60_000);
});

describe("exports", () => {
  async function exported(org: string, boardId: string, input: Record<string, unknown>) {
    const asked = await POST<Answer<{ id: string; status: string }>>(
      app,
      `/api/v1/boards/${boardId}/exports`,
      input,
      withAuth(),
    );
    expect(asked.status).toBe(201);
    expect(asked.json.data.status).toBe("pending");
    await runJobForTest(
      exportBoardJob,
      { organizationId: org, exportId: asked.json.data.id },
      attempt(),
    );
    const read = await GET<Answer<{ id: string; status: string; url: string; expiresAt: string }>>(
      app,
      `/api/v1/exports/${asked.json.data.id}`,
      withAuth(),
    );
    expect(read.json.data.status).toBe("ready");
    const file = await serveScreensFile(read.json.data.url);
    return { ...read.json.data, file };
  }

  it("exports screens as PNG at twice their size, one alone or a zip of them", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const about = (await write(boardId, "about.html", { html: screenHtml("À propos") })).json.data;
    const one = await exported(org.id, boardId, { kind: "png", screens: [home.id] });
    expect(pngWidth(one.file?.body ?? new Uint8Array())).toBe(2 * SCREEN_LIMITS.defaultW);
    const both = await exported(org.id, boardId, { kind: "png", screens: [home.id, about.id] });
    expect(Object.keys(unzipSync(both.file?.body ?? new Uint8Array())).sort()).toEqual([
      "about.png",
      "home.png",
    ]);
  }, 60_000);

  it("exports a page as a PDF, one screen a page", async () => {
    const { boardId, pageId, org } = await pomelo();
    await write(boardId, "home.html", { html: screenHtml("Accueil") });
    await write(boardId, "about.html", { html: screenHtml("À propos") });
    const pdf = await exported(org.id, boardId, { kind: "pdf", page: pageId });
    const text = new TextDecoder("latin1").decode(pdf.file?.body);
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text.match(/\/Type\s*\/Page\b/g)?.length).toBe(2);
  }, 60_000);

  it("exports the board as an archive readable without Boardy: its screens with their parts, assets, fonts, variables and an index", async () => {
    const { boardId, projectId, org } = await pomelo();
    await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      agentKey(),
    );
    await PUT(
      app,
      `/api/v1/projects/${projectId}/variables`,
      { css: ":root{--brand:#f60}" },
      agentKey(),
    );
    await PUT(
      app,
      `/api/v1/boards/${boardId}/parts/nav.html`,
      { html: "<nav>Menu</nav>" },
      agentKey(),
    );
    await write(boardId, "home.html", {
      html: screenHtml(
        "Accueil",
        '<link rel="stylesheet" href="fonts/inter.css"><link rel="stylesheet" href="variables.css"><boardy-part src="parts/nav.html"></boardy-part><img src="assets/logo.png"><a href="about.html" data-cb-id="k3f9a2">À propos</a>',
      ),
    });
    await write(boardId, "about.html", { html: screenHtml("À propos") });
    const archive = await exported(org.id, boardId, { kind: "archive" });
    const files = unzipSync(archive.file?.body ?? new Uint8Array());
    const names = Object.keys(files);
    expect(names).toEqual(
      expect.arrayContaining([
        "index.html",
        "screens/home.html",
        "screens/about.html",
        "screens/parts/nav.html",
        "screens/assets/logo.png",
        "screens/variables.css",
        "screens/fonts/inter.css",
      ]),
    );
    expect(
      names.some((name) => name.startsWith("screens/fonts/inter/") && name.endsWith(".woff2")),
    ).toBe(true);
    const home = new TextDecoder().decode(files["screens/home.html"]);
    expect(home).toContain("<nav>Menu</nav>");
    expect(home).not.toContain("data-boardy");
    // An element's id is Boardy's own (docs/decisions/0033).
    expect(home).toContain('<a href="about.html">À propos</a>');
    const index = new TextDecoder().decode(files["index.html"]);
    expect(index).toContain('href="screens/home.html"');
    for (const [name, bytes] of Object.entries(files)) {
      if (name.endsWith(".woff2") || name.endsWith(".png")) continue;
      expect([name, new TextDecoder().decode(bytes).includes("localhost:3003")]).toEqual([
        name,
        false,
      ]);
    }
  }, 60_000);

  it("names its file after what it holds, sanitised, and keeps the page's order in a zip of PNGs", async () => {
    const { boardId, pageId, org } = await pomelo();
    const one = (
      await write(boardId, "ecran-01.html", { html: screenHtml("Écran 1"), title: "Écran 1", x: 0 })
    ).json.data;
    const three = (await write(boardId, "ecran-03.html", { html: screenHtml("Écran 3"), x: 1000 }))
      .json.data;
    const two = (await write(boardId, "ecran-02.html", { html: screenHtml("Écran 2"), x: 500 }))
      .json.data;
    const board = (
      await GET<Answer<{ revision: number }>>(app, `/api/v1/boards/${boardId}`, withAuth())
    ).json.data;
    const renamed = await PATCH(
      app,
      `/api/v1/boards/${boardId}`,
      { name: 'Maquettes/app: "v2"' },
      withAuth({
        headers: { "idempotency-key": crypto.randomUUID(), "if-match": `"${board.revision}"` },
      }),
    );
    expect(renamed.status).toBe(200);
    const nameOf = (url: string) =>
      decodeURIComponent(new URL(url).pathname.split("/").at(-1) ?? "");
    const alone = await exported(org.id, boardId, { kind: "png", screens: [one.id] });
    expect(nameOf(alone.url)).toBe("Maquettes-app- -v2- · Écran 1.png");
    expect(alone.file?.headers["Content-Disposition"]).toContain(
      `filename*=UTF-8''${encodeURIComponent("Maquettes-app- -v2- · Écran 1.png")}`,
    );
    const zip = await exported(org.id, boardId, {
      kind: "png",
      screens: [one.id, two.id, three.id],
    });
    expect(nameOf(zip.url)).toBe("Maquettes-app- -v2- · screens.zip");
    expect(Object.keys(unzipSync(zip.file?.body ?? new Uint8Array()))).toEqual([
      "ecran-01.png",
      "ecran-02.png",
      "ecran-03.png",
    ]);
    const pdf = await exported(org.id, boardId, { kind: "pdf", page: pageId });
    expect(nameOf(pdf.url)).toMatch(/^Maquettes-app- -v2- · .+\.pdf$/);
    const archive = await exported(org.id, boardId, { kind: "archive" });
    expect(nameOf(archive.url)).toBe("Maquettes-app- -v2-.zip");
  }, 60_000);

  it("packs the board as it is: its index grouped by zone and section, its placed images under assets/board/", async () => {
    const { boardId, pageId, org } = await pomelo();
    const zone = crypto.randomUUID();
    const section = crypto.randomUUID();
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          {
            op: "create",
            id: zone,
            kind: "zone",
            name: "Onboarding",
            x: 0,
            y: 0,
            w: 3000,
            h: 3000,
          },
          {
            op: "create",
            id: section,
            kind: "section",
            parentId: zone,
            name: "Bienvenue",
            x: 40,
            y: 40,
            w: 2000,
            h: 2000,
          },
        ],
      },
      key(),
    );
    await write(boardId, "bienvenue.html", { html: screenHtml("Bienvenue"), parentId: section });
    await write(boardId, "libre.html", { html: screenHtml("Libre"), x: 5000, y: 0 });
    const sent = await POST<Answer<{ fileKey: string }>>(
      app,
      `/api/v1/boards/${boardId}/files`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      key(),
    );
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          {
            op: "create",
            id: crypto.randomUUID(),
            kind: "object",
            x: 6000,
            y: 0,
            w: 100,
            h: 100,
            object: { kind: "image", fileKey: sent.json.data.fileKey },
          },
        ],
      },
      key(),
    );
    const archive = await exported(org.id, boardId, { kind: "archive" });
    const files = unzipSync(archive.file?.body ?? new Uint8Array());
    const images = Object.keys(files).filter((name) => name.startsWith("assets/board/"));
    expect(images).toHaveLength(1);
    expect(images[0]).toEndWith(".png");
    const index = new TextDecoder().decode(files["index.html"]);
    const at = (text: string) => index.indexOf(text);
    expect(at("Onboarding")).toBeGreaterThan(-1);
    expect(at("Onboarding")).toBeLessThan(at("Bienvenue</"));
    expect(at("Bienvenue</")).toBeLessThan(at('href="screens/bienvenue.html"'));
    expect(index).toContain(`src="${images[0]}"`);
  }, 60_000);

  it("is its maker's alone, and leaves after its 24 hours", async () => {
    const { boardId, org } = await pomelo();
    const asked = await POST<Answer<{ id: string }>>(
      app,
      `/api/v1/boards/${boardId}/exports`,
      { kind: "archive" },
      withAuth(),
    );
    const other = await insertTestUser();
    await addTestMember(org.id, other.id, "editor");
    await setTestUser(other, createTestSession(other.id, { activeOrganizationId: org.id }));
    expect((await GET(app, `/api/v1/exports/${asked.json.data.id}`, withAuth())).status).toBe(404);
    await db
      .update(screenExports)
      .set({ expiresAt: sql`now() - interval '1 minute'`, status: "ready" })
      .where(eq(screenExports.id, asked.json.data.id));
    expect(await sweepExpiredExports()).toBe(1);
    expect(await db.select().from(screenExports)).toHaveLength(0);
  });

  it("an export whose job gives up is failed, never left pending", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const asked = await POST<Answer<{ id: string }>>(
      app,
      `/api/v1/boards/${boardId}/exports`,
      { kind: "png", screens: [home.id] },
      withAuth(),
    );
    // Archived before the job came to it: nothing is left to draw.
    await db.update(screens).set({ archivedAt: new Date() }).where(eq(screens.id, home.id));
    await runJobForTest(
      exportBoardJob,
      { organizationId: org.id, exportId: asked.json.data.id },
      attempt(),
    );
    const read = await GET<Answer<{ status: string; url: string | null }>>(
      app,
      `/api/v1/exports/${asked.json.data.id}`,
      withAuth(),
    );
    expect(read.json.data).toMatchObject({ status: "failed", url: null });
    const [row] = await db
      .select()
      .from(screenExports)
      .where(and(eq(screenExports.id, asked.json.data.id)));
    expect(row?.expiresAt).not.toBeNull();
  });
});

describe("what the renderer and the origin hold back", () => {
  it("draws a screen with another site's files, read for it within the drawing's bounds, the origin itself answering none", async () => {
    const asked: string[] = [];
    const undo = replaceOutsideSource(async (address) => {
      asked.push(address);
      if (address === "https://cdn.example.com/grow.js")
        return {
          bytes: new TextEncoder().encode('document.body.style.height = "1500px";'),
          mediaType: "text/javascript",
          allowOrigin: null,
        };
      if (address.startsWith("https://images.example.com/"))
        return { bytes: ONE_PIXEL_PNG, mediaType: "image/png", allowOrigin: null };
      return null;
    });
    try {
      const { boardId, org } = await pomelo();
      const images = Array.from(
        { length: 90 },
        (_, at) => `<img src="https://images.example.com/${at}.png">`,
      ).join("");
      const written = await write(boardId, "home.html", {
        html: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}</style></head><body><script src="https://cdn.example.com/grow.js"></script><script src="http://cdn.example.com/plain.js"></script>${images}</body></html>`,
      });
      await runJobForTest(
        drawScreenImageJob,
        { organizationId: org.id, screenId: written.json.data.id },
        attempt(),
      );
      // The library ran in the drawing: the page is as tall as its script made it.
      const drawn = await GET<Answer<Screen>>(
        app,
        `/api/v1/screens/${written.json.data.id}`,
        withAuth(),
      );
      expect(drawn.json.data.h).toBe(1500);
      // Each address is read once for the screen's three images, a drawing's files bounded, and
      // nothing over http.
      expect(asked).toContain("https://cdn.example.com/grow.js");
      expect(new Set(asked).size).toBe(asked.length);
      expect(asked.length).toBe(80);
      expect(asked.every((address) => address.startsWith("https://"))).toBe(true);
      // Only a drawing reads another site: the origin answers its own files alone.
      expect(await serveScreensFile("https://cdn.example.com/grow.js")).toBeNull();
    } finally {
      undo();
    }
  });

  it("lets no screen's script open a socket through WebRTC: a TURN over TCP to a local listener is never reached", async () => {
    let connections = 0;
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open() {
          connections++;
        },
        data() {},
      },
    });
    const html = `<!doctype html><script>
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "turn:127.0.0.1:${listener.port}?transport=tcp", username: "u", credential: "p" }], iceTransportPolicy: "relay" });
      pc.createDataChannel("x"); pc.createOffer().then((offer) => pc.setLocalDescription(offer));
    </script>`;
    try {
      await evaluate(
        {
          url: "http://localhost:3003/b/t/probe.html",
          serve: async () => ({
            status: 200,
            body: new TextEncoder().encode(html),
            headers: { "Content-Type": "text/html" },
          }),
          width: 390,
          height: 844,
          scale: 1,
        },
        "new Promise((done) => setTimeout(done, 3000))",
      );
      expect(connections).toBe(0);
    } finally {
      listener.stop(true);
    }
  }, 30_000);

  it("gives a rewritten screen a new address, and answers its files no-cache, by their hash, 304 while unchanged", async () => {
    const { boardId, pageId, projectId } = await pomelo();
    const first = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    expect(first.url).toEndWith(`/home.html?v=1.${SERVED_TAG}`);
    await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/logo.png`,
      { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
      agentKey(),
    );
    const origin = createScreensOrigin();
    const base = first.url.replace(`home.html?v=1.${SERVED_TAG}`, "");
    for (const path of ["home.html", "variables.css", "assets/logo.png"]) {
      const answer = await origin.request(new URL(`${base}${path}`).pathname);
      expect([path, answer.status, answer.headers.get("cache-control")]).toEqual([
        path,
        200,
        "no-cache",
      ]);
      const tag = answer.headers.get("etag") ?? "";
      expect(tag).toMatch(/^"[0-9a-f]{64}"$/);
      const again = await origin.request(new URL(`${base}${path}`).pathname, {
        headers: { "if-none-match": tag },
      });
      expect([path, again.status]).toEqual([path, 304]);
    }
    // At its version's own address, the one a board lays it from, the browser keeps it: laid
    // again, it asks nothing. At a version it has left, it is asked again.
    const laid = new URL(first.url).pathname;
    const kept = await origin.request(`${laid}?v=1.${SERVED_TAG}`);
    expect([kept.status, kept.headers.get("cache-control"), kept.headers.get("etag")]).toEqual([
      200,
      "private, max-age=3600",
      null,
    ]);
    expect(kept.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect((await origin.request(`${laid}?v=0`)).headers.get("cache-control")).toBe("no-cache");
    // Nor at its version with what an earlier release added (its fingerprint): asked again.
    expect((await origin.request(`${laid}?v=1`)).headers.get("cache-control")).toBe("no-cache");
    // Where one port serves both, the host alone says which: the origin's, or the API's.
    expect(namesScreensOrigin(new Request(`${base}home.html`))).toBe(true);
    expect(namesScreensOrigin(new Request("http://localhost:3001/api/v1/me"))).toBe(false);
    // A picture read in CORS mode by a page whose request carries a header of its own is asked
    // for first: the origin lets any page read what a signed address serves, with no credential.
    const asked = await origin.request(new URL(`${base}assets/logo.png`).pathname, {
      method: "OPTIONS",
      headers: {
        origin: "https://app.example",
        "access-control-request-method": "GET",
        "access-control-request-headers": "x-forwarded-for",
      },
    });
    expect([
      asked.status,
      asked.headers.get("access-control-allow-origin"),
      asked.headers.get("access-control-allow-headers"),
      asked.headers.get("access-control-allow-credentials"),
    ]).toEqual([204, "*", "x-forwarded-for", null]);
    await write(boardId, "home.html", { html: screenHtml("Accueil v2") });
    const page = await readPage(pageId);
    expect(page.screens[0]?.url).toEndWith(`/home.html?v=2.${SERVED_TAG}`);
    expect((page.screens[0] as Place & { version: number }).version).toBe(2);
  });

  it("answers a malformed id 404, and serves no image of an archived screen", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: home.id },
      attempt(),
    );
    const drawn =
      (await GET<Answer<Screen>>(app, `/api/v1/screens/${home.id}`, withAuth())).json.data.image
        .small ?? "";
    expect(await serveScreensFile(drawn)).not.toBeNull();
    const origin = createScreensOrigin();
    const base = new URL(home.url).pathname.replace(/home\.html(\?.*)?$/, "");
    for (const path of [
      "files/not-an-id",
      "images/not-an-id/small.png",
      "sections/not-an-id.png",
    ]) {
      expect([path, (await origin.request(`${base}${path}`)).status]).toEqual([path, 404]);
    }
    await DELETE(app, `/api/v1/screens/${home.id}`, removed);
    expect(await serveScreensFile(drawn)).toBeNull();
  }, 60_000);

  it("draws nothing of a screen deleted with its zone, and does not fail for it", async () => {
    const { boardId, pageId, org } = await pomelo();
    const zoneId = await insertTestZone(org.id, pageId);
    const home = (
      await write(boardId, "home.html", { html: screenHtml("Accueil"), parentId: zoneId })
    ).json.data;
    await DELETE(app, `/api/v1/nodes/${zoneId}`, removed);
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: home.id },
      attempt(),
    );
    const [row] = await db
      .select({ imageKey: screens.imageKey })
      .from(screens)
      .where(eq(screens.id, home.id));
    expect(row?.imageKey).toBeNull();
  }, 60_000);

  it("draws a screen once at a time: a drawing that meets another's hold leaves the screen to it", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const grant = grantAccess(org.id, "job-payload");
    const holder = crypto.randomUUID();
    expect(await claimScreenImage(grant, home.id, holder, 120)).toBe(true);
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: home.id },
      attempt(),
    );
    const [held] = await db
      .select({ imageKey: screens.imageKey })
      .from(screens)
      .where(eq(screens.id, home.id));
    expect(held?.imageKey).toBeNull();
    await releaseScreenImage(grant, home.id, holder);
    await runJobForTest(
      drawScreenImageJob,
      { organizationId: org.id, screenId: home.id },
      attempt(),
    );
    const [drawn] = await db
      .select({ imageKey: screens.imageKey })
      .from(screens)
      .where(eq(screens.id, home.id));
    expect(drawn?.imageKey).not.toBeNull();
  }, 60_000);

  /** The screen's drawing jobs waiting in the queue, their payloads. */
  async function queuedDrawings(screenId: string) {
    const rows = rawRows<{ data: { screenId: string; again?: "after-failure" } }>(
      await db.execute(
        sql`select data from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name} and state = 'created'`,
      ),
    );
    return rows.map((row) => row.data).filter((data) => data.screenId === screenId);
  }

  it("a lone write on another board is drawn before the rest of a board's burst, not behind it", async () => {
    const { org, user, boardId } = await pomelo();
    await db.execute(
      sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
    );
    const burst: string[] = [];
    for (let i = 0; i < 8; i++)
      burst.push(
        (await write(boardId, `fiche-${i}.html`, { html: screenHtml(`Fiche ${i}`) })).json.data.id,
      );
    const other = await maquettesOf(org.id);
    await linkOf(user.id, org.id, other.projectId);
    const lone = (await write(other.boardId, "home.html", { html: screenHtml("Accueil") })).json
      .data.id;
    // The order pg-boss fetches in.
    const order = rawRows<{ data: { screenId: string } }>(
      await db.execute(
        sql`select data from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name} and state = 'created' order by priority desc, created_on`,
      ),
    ).map((row) => row.data.screenId);
    expect(order).toHaveLength(9);
    // Behind the burst's first drawing at most, never its eight.
    expect(order.indexOf(lone)).toBeLessThanOrEqual(1);
    expect(order.filter((id) => burst.includes(id))).toEqual(burst);
  }, 60_000);

  it("a part rewritten under 8 screens does not keep a lone write elsewhere behind its 8 drawings", async () => {
    const { org, user, boardId } = await pomelo();
    await PUT(
      app,
      `/api/v1/boards/${boardId}/parts/nav.html`,
      { html: "<nav>Pomelo</nav>" },
      agentKey(),
    );
    for (let i = 0; i < 8; i++)
      await write(boardId, `fiche-${i}.html`, {
        html: screenHtml(`Fiche ${i}`, '<boardy-part src="parts/nav.html"></boardy-part>'),
      });
    await db.execute(
      sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
    );
    // One write of the part: its eight screens owed at once.
    await PUT(
      app,
      `/api/v1/boards/${boardId}/parts/nav.html`,
      { html: "<nav>Pomelo · v2</nav>" },
      agentKey(),
    );
    const other = await maquettesOf(org.id);
    await linkOf(user.id, org.id, other.projectId);
    const lone = (await write(other.boardId, "home.html", { html: screenHtml("Accueil") })).json
      .data.id;
    const order = rawRows<{ data: { screenId: string } }>(
      await db.execute(
        sql`select data from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name} and state = 'created' order by priority desc, created_on`,
      ),
    ).map((row) => row.data.screenId);
    expect(order).toHaveLength(9);
    expect(order.indexOf(lone)).toBeLessThanOrEqual(1);
  }, 60_000);

  it("an agent that waits for a screen has it drawn before the rest of its board's burst", async () => {
    const { boardId } = await pomelo();
    for (let i = 0; i < 4; i++)
      await write(boardId, `fiche-${i}.html`, { html: screenHtml(`Fiche ${i}`) });
    const before = { ...IMAGE_WAIT };
    Object.assign(IMAGE_WAIT, { withinMs: 60, everyMs: 20 });
    try {
      const image = `/api/v1/boards/${boardId}/screens/fiche-3.html/image?size=small`;
      /** The order pg-boss fetches in, by path. */
      const drawn = async () =>
        rawRows<{ path: string }>(
          await db.execute(
            sql`select s.path from ${sql.identifier(JOBS_SCHEMA)}.job j join screen s on s.id::text = j.data->>'screenId'
                where j.name = ${drawScreenImageJob.name} and j.state = 'created' and s.board_id = ${boardId}
                order by j.priority desc, j.created_on`,
          ),
        ).map((row) => row.path);
      // Asked with no wait, the queue is left as it is.
      await GET(app, image, agentKey());
      expect((await drawn()).indexOf("fiche-3.html")).toBe(3);
      await GET(app, `${image}&wait=true`, agentKey());
      expect((await drawn())[0]).toBe("fiche-3.html");
      // Once a call, however often it looks while it waits.
      expect((await drawn()).filter((path) => path === "fiche-3.html")).toHaveLength(2);
    } finally {
      Object.assign(IMAGE_WAIT, before);
    }
  }, 60_000);

  it("a worker that stops mid-drawing leaves a retry, not a completed job", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const stop = new AbortController();
    stop.abort();
    const run = attempt();
    const stopped = runAsJob(
      drawScreenImageJob.name,
      () => runJobForTest(drawScreenImageJob, { organizationId: org.id, screenId: home.id }, run),
      null,
      run,
      stop.signal,
    );
    await expect(stopped).rejects.toThrow("The worker stops");
  }, 60_000);

  it("writes that continue past the drawing's turns still end with an image of the last content", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    await db.execute(
      sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
    );
    const before = { ...DRAW_BOUND };
    // One turn of no drawing: the job ends as it would after its turns, the image still stale.
    DRAW_BOUND.turns = 1;
    DRAW_BOUND.passes = 0;
    try {
      await runJobForTest(
        drawScreenImageJob,
        { organizationId: org.id, screenId: home.id },
        attempt(),
      );
    } finally {
      Object.assign(DRAW_BOUND, before);
    }
    const next = await queuedDrawings(home.id);
    expect(next.length).toBeGreaterThan(0);
    await write(boardId, "home.html", { html: screenHtml("Dernier") });
    await runJobForTest(drawScreenImageJob, { organizationId: org.id, ...next[0] }, attempt());
    const read = await GET<Answer<Screen>>(app, `/api/v1/screens/${home.id}`, withAuth());
    expect(read.json.data.image.drawing).toBe(false);
  }, 60_000);

  it("a drawing that spent its retries leaves one fresh drawing, and that one's give-up none", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    await db.execute(
      sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
    );
    await giveUpForTest(drawScreenImageJob, { organizationId: org.id, screenId: home.id }, null);
    const again = await queuedDrawings(home.id);
    expect(again).toHaveLength(1);
    await giveUpForTest(drawScreenImageJob, { organizationId: org.id, ...again[0] }, null);
    expect(await queuedDrawings(home.id)).toHaveLength(1);
  }, 60_000);

  it("a screen long to draw leaves for the slow drawings, a give-up's mark with it", async () => {
    const { boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const payload = { organizationId: org.id, screenId: home.id };
    const usual = PAGE_LIFE.quickMs;
    PAGE_LIFE.quickMs = 0;
    try {
      // One of a burst, behind the lone writes elsewhere: it stays behind them.
      await runJobForTest(drawScreenImageJob, payload, { ...attempt(), priority: -10_000 });
      await runJobForTest(drawScreenImageJob, { ...payload, again: "after-failure" }, attempt());
    } finally {
      PAGE_LIFE.quickMs = usual;
    }
    const jobs = rawRows<{ data: object; priority: number }>(
      await db.execute(
        sql`select data, priority from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawSlowScreenImageJob.name} order by created_on`,
      ),
    );
    const slow = jobs.map(({ data }) => data);
    // Without its mark, one no browser can draw would go from one queue to the other for good.
    expect(slow).toEqual([payload, { ...payload, again: "after-failure" }]);
    expect(jobs.map(({ priority }) => priority)).toEqual([-10_000, 0]);
    const read = () => GET<Answer<Screen>>(app, `/api/v1/screens/${home.id}`, withAuth());
    expect((await read()).json.data.image).toMatchObject({ drawing: true });
    await runJobForTest(drawSlowScreenImageJob, slow[0], attempt());
    expect((await read()).json.data.image).toMatchObject({ drawing: false });
  }, 60_000);

  it("a page that answers nothing is given up on at its one slow drawing, until its next write", async () => {
    const { boardId, org } = await pomelo();
    const loops = "<script>onload = () => setTimeout(() => { for (;;) {} }, 50)</script>";
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil", loops) })).json
      .data;
    const payload = { organizationId: org.id, screenId: home.id };
    await db.execute(
      sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
    );
    const usual = { ...PAGE_LIFE };
    PAGE_LIFE.withinMs = 2_000;
    try {
      // Its attempt succeeds, so none follows, and neither does a drawing after a failure.
      await runJobForTest(drawSlowScreenImageJob, payload, attempt());
    } finally {
      Object.assign(PAGE_LIFE, usual);
    }
    const kept = async () =>
      (await db.select().from(screens).where(eq(screens.id, home.id)))[0]?.imageFailure;
    expect(await kept()).toMatchObject({ reason: "timeout", settled: true });
    expect(await queuedDrawings(home.id)).toEqual([]);
    // Asked again as it is, it is not opened again.
    await runJobForTest(drawScreenImageJob, payload, attempt());
    expect(await kept()).toMatchObject({ reason: "timeout", settled: true });
    await write(boardId, "home.html", { html: screenHtml("Accueil") });
    await runJobForTest(drawScreenImageJob, payload, attempt());
    const read = await GET<Answer<Screen>>(app, `/api/v1/screens/${home.id}`, withAuth());
    expect(read.json.data.image.drawing).toBe(false);
  }, 60_000);

  it("a page that answered nothing is drawn again when one of its images came meanwhile", async () => {
    const { boardId, projectId, org } = await pomelo();
    // Its image missing, it asks another site for one, then loops.
    const loops = `<img src="assets/late.png"><script>
      onload = () => {
        if (document.images[0].naturalWidth > 0) return;
        const gate = new Image();
        gate.onload = () => { for (;;) {} };
        gate.src = "https://images.example.com/gate.png";
      };
    </script>`;
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil", loops) })).json
      .data;
    let came = 0;
    const undo = replaceOutsideSource(async () => {
      const sent = await PUT(
        app,
        `/api/v1/projects/${projectId}/assets/late.png`,
        { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
        agentKey(),
      );
      if (sent.status < 300) came++;
      return { bytes: ONE_PIXEL_PNG, mediaType: "image/png", allowOrigin: null };
    });
    const usual = { ...PAGE_LIFE };
    PAGE_LIFE.withinMs = 3_000;
    try {
      const payload = { organizationId: org.id, screenId: home.id };
      await runJobForTest(drawSlowScreenImageJob, payload, attempt());
    } finally {
      Object.assign(PAGE_LIFE, usual);
      undo();
    }
    expect(came).toBe(1);
    const read = await GET<Answer<Screen>>(app, `/api/v1/screens/${home.id}`, withAuth());
    expect(read.json.data.image).toMatchObject({ drawing: false, drawnAt: expect.any(String) });
  }, 60_000);

  it("refuses a fourth export waited on, and a PDF of more screens than an export takes", async () => {
    const { boardId, pageId, org } = await pomelo();
    for (let i = 0; i < SCREEN_LIMITS.pendingExports; i++) {
      expect(
        (await POST(app, `/api/v1/boards/${boardId}/exports`, { kind: "archive" }, withAuth()))
          .status,
      ).toBe(201);
    }
    const fourth = await POST(
      app,
      `/api/v1/boards/${boardId}/exports`,
      { kind: "archive" },
      withAuth(),
    );
    expect(fourth.status).toBe(403);
    expectFail(fourth.json, "EXPORT_LIMIT_REACHED");
    await db.delete(screenExports);
    await fillScreens(org.id, boardId, pageId, SCREEN_LIMITS.exportScreens + 1, 0);
    const pdf = await POST(
      app,
      `/api/v1/boards/${boardId}/exports`,
      { kind: "pdf", page: pageId },
      withAuth(),
    );
    expect(pdf.status).toBe(413);
    expectFail(pdf.json, "EXPORT_TOO_LARGE");
  });

  it("refuses a PNG of a screen its board does not show: another board's is never named by the export", async () => {
    const { user, boardId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    const kept = await maquettesOf(org.id);
    await linkOf(user.id, org.id, kept.projectId);
    const secret = (
      await write(kept.boardId, "home.html", {
        html: screenHtml("Offre"),
        title: "Offre de rachat",
      })
    ).json.data;
    for (const screens of [[secret.id], [home.id, secret.id], [crypto.randomUUID()]]) {
      const asked = await POST(
        app,
        `/api/v1/boards/${boardId}/exports`,
        { kind: "png", screens },
        withAuth(),
      );
      expect(asked.status).toBe(404);
      expectFail(asked.json, "SCREEN_NOT_FOUND");
      expect(JSON.stringify(asked.json)).not.toContain("rachat");
    }
    expect(await db.select().from(screenExports)).toEqual([]);
  });

  it("packs in an archive the assets its screens name alone, and fails one past its bound", async () => {
    const { boardId, projectId, org } = await pomelo();
    for (const name of ["named.png", "other.png"]) {
      await PUT(
        app,
        `/api/v1/projects/${projectId}/assets/${name}`,
        { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
        agentKey(),
      );
    }
    await write(boardId, "home.html", {
      html: screenHtml("Accueil", '<img src="assets/named.png">'),
    });
    const asked = await POST<Answer<{ id: string }>>(
      app,
      `/api/v1/boards/${boardId}/exports`,
      { kind: "archive" },
      withAuth(),
    );
    await runJobForTest(
      exportBoardJob,
      { organizationId: org.id, exportId: asked.json.data.id },
      attempt(),
    );
    const ready = await GET<Answer<{ url: string }>>(
      app,
      `/api/v1/exports/${asked.json.data.id}`,
      withAuth(),
    );
    const names = Object.keys(
      unzipSync((await serveScreensFile(ready.json.data.url))?.body ?? new Uint8Array()),
    );
    expect(names).toContain("screens/assets/named.png");
    expect(names).not.toContain("screens/assets/other.png");
    const before = EXPORT_BOUND.bytes;
    EXPORT_BOUND.bytes = 10;
    try {
      const big = await POST<Answer<{ id: string }>>(
        app,
        `/api/v1/boards/${boardId}/exports`,
        { kind: "archive" },
        withAuth(),
      );
      await runJobForTest(
        exportBoardJob,
        { organizationId: org.id, exportId: big.json.data.id },
        attempt(),
      );
      const read = await GET<Answer<{ status: string }>>(
        app,
        `/api/v1/exports/${big.json.data.id}`,
        withAuth(),
      );
      expect(read.json.data.status).toBe("failed");
    } finally {
      EXPORT_BOUND.bytes = before;
    }
  }, 60_000);

  it("fails a PNG or PDF export whose drawings pass the bound, saying so, never retried", async () => {
    const { boardId, pageId, org } = await pomelo();
    const home = (await write(boardId, "home.html", { html: screenHtml("Accueil") })).json.data;
    await write(boardId, "about.html", { html: screenHtml("À propos") });
    const before = EXPORT_BOUND.bytes;
    EXPORT_BOUND.bytes = 10;
    try {
      for (const input of [
        { kind: "png", screens: [home.id] },
        { kind: "pdf", page: pageId },
      ]) {
        const asked = await POST<Answer<{ id: string }>>(
          app,
          `/api/v1/boards/${boardId}/exports`,
          input,
          withAuth(),
        );
        // Resolved, not thrown: pg-boss completes the job rather than retrying it.
        await runJobForTest(
          exportBoardJob,
          { organizationId: org.id, exportId: asked.json.data.id },
          attempt(),
        );
        const read = await GET<Answer<{ status: string; failure: string | null }>>(
          app,
          `/api/v1/exports/${asked.json.data.id}`,
          withAuth(),
        );
        expect([input.kind, read.json.data.status, read.json.data.failure]).toEqual([
          input.kind,
          "failed",
          "too_large",
        ]);
      }
    } finally {
      EXPORT_BOUND.bytes = before;
    }
  }, 60_000);

  it("checks access before it decodes a file: a viewer's large image is refused for its access", async () => {
    const { boardId, org } = await pomelo();
    const viewer = await insertTestUser();
    await addTestMember(org.id, viewer.id, "viewer");
    await setTestUser(viewer, createTestSession(viewer.id, { activeOrganizationId: org.id }));
    const big = new Uint8Array(SCREEN_LIMITS.fileBytes + 1);
    big.set(ONE_PIXEL_PNG);
    const answer = await POST(
      app,
      `/api/v1/boards/${boardId}/files`,
      { mediaType: "image/png", data: base64(big) },
      key(),
    );
    expect(answer.status).toBe(403);
  });

  it("refuses a file past its route's body ceiling as too large, naming its bound, never a bare payload refusal", async () => {
    const { boardId, projectId } = await pomelo();
    const huge = base64(new Uint8Array(20 * 1024 * 1024));
    const image = await POST(
      app,
      `/api/v1/boards/${boardId}/files`,
      { mediaType: "image/png", data: huge },
      key(),
    );
    expect(image.status).toBe(413);
    expectFail(image.json, "FILE_TOO_LARGE");
    expect((image.json as { detail?: string }).detail).toBe("The file is larger than 10 MB");
    const asset = await PUT(
      app,
      `/api/v1/projects/${projectId}/assets/photo.png`,
      { mediaType: "image/png", data: huge },
      agentKey(),
    );
    expect(asset.status).toBe(413);
    expectFail(asset.json, "FILE_TOO_LARGE");
    const screen = await write(boardId, "lourd.html", { html: "x".repeat(6 * 1024 * 1024) });
    expect(screen.status).toBe(413);
    expectFail(screen.json, "FILE_TOO_LARGE");
    expect(screen.json.detail).toBe("The file is larger than 2 MB");
  });

  it("refuses a large body that is not JSON before reading it", async () => {
    const { boardId } = await pomelo();
    const answer = await app.request(`http://localhost/api/v1/boards/${boardId}/files`, {
      method: "POST",
      headers: {
        ...withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }).headers,
        "content-type": "text/plain",
        // As a client sends a body it holds whole; one sent chunked is the next test's.
        "content-length": String(200 * 1024),
      },
      body: "x".repeat(200 * 1024),
    });
    expect(answer.status).toBe(415);
  });

  it("refuses a chunked body that is not JSON, unauthenticated, without reading it past the limit", async () => {
    const { boardId } = await pomelo();
    clearTestUser();
    const chunk = new Uint8Array(16 * 1024).fill(120);
    let pulled = 0;
    // 14 MB sent with no Content-Length, as `Transfer-Encoding: chunked` arrives.
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= 14 * 1024 * 1024) return controller.close();
        pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const answer = await app.request(`http://localhost/api/v1/boards/${boardId}/files`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body,
      duplex: "half",
    } as RequestInit);
    expect(answer.status).toBe(413);
    expect(pulled).toBeLessThan(env.BODY_LIMIT_BYTES + 4 * chunk.byteLength);
  });
});

describeIsolation(screensIsolation);
