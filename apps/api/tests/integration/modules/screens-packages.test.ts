import { beforeEach, describe, expect, it } from "bun:test";
import type {
  PackageFilesDTO,
  PackageIndexDTO,
  ScreenPackagesDTO,
} from "@app/types/modules/screens/dto";
import { SCREENS_JOBS } from "@app/types/modules/screens/jobs";
import { PACKAGE_LIMITS, SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq } from "drizzle-orm";
import { env } from "../../../src/config/env";
import { member, shares } from "../../../src/db/schema";
import { boardToken } from "../../../src/modules/screens/addresses";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { placeholderOf } from "../../../src/modules/screens/placeholders";
import { forgetBuiltPackages, PACKAGE_TAG } from "../../../src/modules/screens/service/packages";
import { SHELL_PATH } from "../../../src/modules/screens/shell";
import { expectFail } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestUser,
} from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { GET, PUT, withAgent, withAuth } from "../../helpers/request";
import {
  base64,
  maquettesOf,
  ONE_PIXEL_PNG,
  screenHtml,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/**
 * A screen's page kept on the machine: its document, the index of
 * its project's files and their bytes, the board's own reads.
 */
const app = createTestApp();
const store = startScreensStore();

sendsJobs(SCREENS_JOBS);

type Answer<T> = { data: T; code?: string };

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  forgetBuiltPackages();
});

let agentSecret = "";
const agentKey = () =>
  withAgent(agentSecret, { headers: { "idempotency-key": crypto.randomUUID() } });

async function pomelo() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  agentSecret = (await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] })).secret;
  return { user, org, ...made };
}

const decoded = (data: string) => new TextDecoder().decode(Buffer.from(data, "base64"));

async function screen(boardId: string, path: string, body: string) {
  const written = await PUT<Answer<{ id: string; version: number }>>(
    app,
    `/api/v1/boards/${boardId}/screens/${path}`,
    { html: screenHtml("Accueil", body) },
    agentKey(),
  );
  expect(written.status).toBe(200);
  return written.json.data;
}

function asset(projectId: string, name: string, bytes: Uint8Array) {
  return PUT(
    app,
    `/api/v1/projects/${projectId}/assets/${name}`,
    { mediaType: "image/png", data: base64(bytes) },
    agentKey(),
  );
}

const packages = (boardId: string, query: string) =>
  GET<Answer<ScreenPackagesDTO>>(app, `/api/v1/boards/${boardId}/packages?${query}`, withAuth());
const files = (boardId: string, query: string) =>
  GET<Answer<PackageFilesDTO>>(app, `/api/v1/boards/${boardId}/package-files?${query}`, withAuth());
const index = (boardId: string, headers: Record<string, string> = {}) =>
  GET<Answer<PackageIndexDTO>>(
    app,
    `/api/v1/boards/${boardId}/package-index`,
    withAuth({ headers }),
  );

const PAGE = '<link rel="stylesheet" href="variables.css"><img src="assets/logo.png">';

describe("a screen's package", () => {
  it("answers each screen's document at its key, its files as placeholders, never as a page", async () => {
    const { boardId, projectId } = await pomelo();
    await asset(projectId, "logo.png", ONE_PIXEL_PNG);
    const home = await screen(boardId, "home.html", PAGE);
    const read = await packages(boardId, `screens=${home.id}`);
    expect(read.status).toBe(200);
    expect(read.raw.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(read.raw.headers.get("x-content-type-options")).toBe("nosniff");
    expect(read.raw.headers.get("server-timing")).toContain("build;dur=");
    const [one] = read.json.data.packages;
    expect(one?.key).toBe(`${home.id}@${home.version}.${PACKAGE_TAG}`);
    expect(new Set(one?.names)).toEqual(new Set(["variables.css", "assets/logo.png"]));
    const document = decoded(one?.document ?? "");
    expect(document).toContain(`href="${placeholderOf("variables.css")}"`);
    expect(document).toContain(`src="${placeholderOf("assets/logo.png")}"`);
    // The page its origin serves, its link script and the file's SHA-256 included.
    expect(document).toContain('data-boardy="links"');
    expect(read.json.data.absent).toEqual([]);
  });

  it("builds a document once per key, and a write of an asset changes no document but moves the index's seal", async () => {
    const { boardId, projectId } = await pomelo();
    await asset(projectId, "logo.png", ONE_PIXEL_PNG);
    const home = await screen(boardId, "home.html", PAGE);
    const first = await packages(boardId, `screens=${home.id}`);
    const before = await index(boardId);
    const board = await GET<Answer<{ filesSeal: string }>>(
      app,
      `/api/v1/boards/${boardId}`,
      withAuth(),
    );
    expect(board.json.data.filesSeal).toBe(before.json.data.seal);
    // Read again unchanged: 304.
    const same = await index(boardId, { "if-none-match": `"${before.json.data.seal}"` });
    expect(same.status).toBe(304);

    const again = await packages(boardId, `screens=${home.id}`);
    expect(again.raw.headers.get("server-timing")).toContain("cached;dur=1");
    expect(again.raw.headers.get("server-timing")).toContain("reads;dur=0");

    const bigger = new Uint8Array([...ONE_PIXEL_PNG, 0, 0, 0]);
    expect((await asset(projectId, "logo.png", bigger)).status).toBe(200);
    const after = await packages(boardId, `screens=${home.id}`);
    expect(after.json.data.packages).toEqual(first.json.data.packages);
    const moved = await index(boardId);
    expect(moved.json.data.seal).not.toBe(before.json.data.seal);
    const logo = moved.json.data.files.find((file) => file.path === "assets/logo.png");
    expect(logo?.size).toBe(bigger.byteLength);
    const board2 = await GET<Answer<{ filesSeal: string }>>(
      app,
      `/api/v1/boards/${boardId}`,
      withAuth(),
    );
    expect(board2.json.data.filesSeal).toBe(moved.json.data.seal);
    expect(moved.json.data).toMatchObject({ tag: PACKAGE_TAG, shell: SHELL_PATH });
  });

  it("answers a file's bytes by path, a sheet's own files as placeholders, and what a page reads from its address as absent", async () => {
    const { boardId, projectId } = await pomelo();
    await asset(projectId, "logo.png", ONE_PIXEL_PNG);
    expect(
      (
        await PUT(
          app,
          `/api/v1/projects/${projectId}/variables`,
          { css: ":root{--brand:#f60}.a{background:url(assets/logo.png)}" },
          agentKey(),
        )
      ).status,
    ).toBe(200);
    const read = await files(
      boardId,
      "paths=assets/logo.png,variables.css,assets/none.png,files/x",
    );
    expect(read.status).toBe(200);
    const [logo, sheet] = read.json.data.files;
    expect(logo).toMatchObject({ path: "assets/logo.png", mediaType: "image/png", names: [] });
    expect(Buffer.from(logo?.data ?? "", "base64")).toEqual(Buffer.from(ONE_PIXEL_PNG));
    expect(sheet?.names).toEqual(["assets/logo.png"]);
    expect(decoded(sheet?.data ?? "")).toBe(
      `:root{--brand:#f60}.a{background:url(${placeholderOf("assets/logo.png")})}`,
    );
    const indexed = (await index(boardId)).json.data.files;
    expect(indexed.map((one) => [one.path, one.sha256])).toContainEqual([
      "assets/logo.png",
      logo?.sha256 ?? "",
    ]);
    expect(read.json.data.absent).toEqual(["assets/none.png", "files/x"]);
  });

  it("tells a guest of the board alone of the files its screens name, never of the project's others", async () => {
    const { user, org, boardId, projectId } = await pomelo();
    for (const name of ["logo.png", "nav.png", "fond.png", "contrat-secret.png"])
      expect((await asset(projectId, name, ONE_PIXEL_PNG)).status).toBe(200);
    const sheet = { css: ".a{background:url(assets/fond.png)}" };
    await PUT(app, `/api/v1/projects/${projectId}/variables`, sheet, agentKey());
    await PUT(
      app,
      `/api/v1/boards/${boardId}/parts/nav.html`,
      { html: '<img src="assets/nav.png">' },
      agentKey(),
    );
    await screen(boardId, "home.html", `${PAGE}<boardy-part src="parts/nav.html"/>`);
    const listed = async () => (await index(boardId)).json.data.files.map(({ path }) => path);
    expect(await listed()).toContain("assets/contrat-secret.png");

    const guest = await insertTestUser();
    await addTestMember(org.id, guest.id, "guest");
    const [held] = await db
      .select({ id: member.id })
      .from(member)
      .where(eq(member.userId, guest.id));
    await db.insert(shares).values({
      organizationId: org.id,
      memberId: held?.id ?? "",
      access: "view",
      projectId,
      boardId,
      sharedByUserId: user.id,
    });
    await setTestUser(guest, createTestSession(guest.id, { activeOrganizationId: org.id }));
    expect((await listed()).sort()).toEqual([
      "assets/fond.png",
      "assets/logo.png",
      "assets/nav.png",
      "variables.css",
    ]);
    // The seal their board's read carries is of what they are told of.
    const board = await GET<Answer<{ filesSeal: string }>>(
      app,
      `/api/v1/boards/${boardId}`,
      withAuth(),
    );
    expect(board.json.data.filesSeal).toBe((await index(boardId)).json.data.seal);
  });

  it("keeps a file past the bound kept at its address", async () => {
    const { boardId, projectId } = await pomelo();
    const big = new Uint8Array(PACKAGE_LIMITS.fileBytes + 1);
    big.set(ONE_PIXEL_PNG);
    expect((await asset(projectId, "big.png", big)).status).toBe(200);
    const read = await files(boardId, "paths=assets/big.png");
    expect(read.json.data).toEqual({ files: [], absent: ["assets/big.png"] });
  });

  it("refuses more screens or files than one read takes, and answers another board's screen as absent", async () => {
    const { boardId, org, user } = await pomelo();
    const ids = Array.from({ length: PACKAGE_LIMITS.screens + 1 }, () => crypto.randomUUID());
    const many = await packages(boardId, `screens=${ids.join(",")}`);
    expect(many.status).toBe(400);
    expectFail(many.json, "VALIDATION_ERROR");
    const paths = Array.from({ length: PACKAGE_LIMITS.files + 1 }, (_, n) => `assets/${n}.png`);
    expectFail((await files(boardId, `paths=${paths.join(",")}`)).json, "VALIDATION_ERROR");
    const other = await maquettesOf(org.id);
    agentSecret = (await insertTestAgentLink(user.id, org.id, { projects: [other.projectId] }))
      .secret;
    const elsewhere = await screen(other.boardId, "home.html", "");
    const read = await packages(boardId, `screens=${elsewhere.id}`);
    expect(read.json.data).toEqual({ packages: [], absent: [elsewhere.id] });
  });

  const part = async (boardId: string, name: string, html: string) =>
    expect(
      (await PUT(app, `/api/v1/boards/${boardId}/parts/${name}.html`, { html }, agentKey())).status,
    ).toBeLessThan(300);
  const include = (name: string) => `<boardy-part src="parts/${name}.html"/>`;

  it("reads no more parts than its page may weigh, however they grew since it was written", async () => {
    const { org, boardId, projectId } = await pomelo();
    const names = Array.from({ length: 24 }, (_, at) => `p${at}`);
    for (const name of names) await part(boardId, name, "<p>a</p>");
    const home = await screen(boardId, "home.html", names.map(include).join(""));
    for (const name of names) await part(boardId, name, "x".repeat(SCREEN_LIMITS.partBytes));
    const reads = () => store.requests.filter((one) => one.method === "GET").length;

    let before = reads();
    const read = await packages(boardId, `screens=${home.id}`);
    expect(decoded(read.json.data.packages[0]?.document ?? "")).toContain("are left out");
    // The screen, the 15 parts that fit, and the one that does not.
    expect(reads() - before).toBe(17);

    before = reads();
    const token = boardToken({ organizationId: org.id, boardId, projectId });
    const page = await serveScreensFile(
      `${new URL(env.SCREENS_ORIGIN).origin}/b/${token}/home.html`,
    );
    expect(new TextDecoder().decode(page?.body)).toContain("are left out");
    expect(reads() - before).toBe(17);
  }, 60_000);

  it("answers heavy pages up to a weight, the rest left to be asked again", async () => {
    const { boardId } = await pomelo();
    await part(boardId, "heavy", "x".repeat(SCREEN_LIMITS.partBytes));
    const left = new Set<string>();
    for (let at = 0; at < 6; at++)
      left.add((await screen(boardId, `s${at}.html`, include("heavy").repeat(15))).id);
    let asked = 0;
    while (left.size > 0) {
      const read = await packages(boardId, `screens=${[...left].join(",")}&ahead=true`);
      const { packages: answered, absent } = read.json.data;
      expect(absent).toEqual([]);
      expect(answered.length).toBeGreaterThan(0);
      // Past 16 MB at the third, one more being built beside it.
      expect(answered.length).toBeLessThanOrEqual(4);
      for (const one of answered) left.delete(one.screenId);
      asked++;
    }
    expect(asked).toBeGreaterThan(1);
  }, 60_000);

  it("serves the shell under the screens' policy, kept for good", async () => {
    const shell = await serveScreensFile(`${new URL(env.SCREENS_ORIGIN).origin}${SHELL_PATH}`);
    expect(shell?.status).toBe(200);
    expect(shell?.headers["Content-Security-Policy"]).toContain("sandbox allow-scripts");
    expect(shell?.headers["Cache-Control"]).toBe("public, max-age=31536000, immutable");
    expect(
      await serveScreensFile(`${new URL(env.SCREENS_ORIGIN).origin}/shell/other.html`),
    ).toBeNull();
  });
});
