import { beforeEach, describe, expect, it } from "bun:test";
import type { DesignBroughtDTO, DesignTokensDTO } from "@app/types/modules/design/dto";
import { and, eq } from "drizzle-orm";
import {
  auditLog,
  member,
  screenParts,
  screens,
  shares,
  variablesSheets,
} from "../../../src/db/schema";
import { kitOf } from "../../../src/modules/design/kits";
import { boardFileUrl, boardToken } from "../../../src/modules/screens/addresses";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestUser,
} from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { GET, keyed, POST, PUT, withAuth, withKey } from "../../helpers/request";
import { maquettesOf, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

const start = (boardId: string, body: object) =>
  POST<{ data: DesignBroughtDTO }>(app, `/api/v1/boards/${boardId}/design-kits`, body, withKey());

async function world() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
  return { ...made, user, org, link };
}

const pathsOf = async () =>
  (await db.select({ path: screens.path, page: screens.pageId }).from(screens)).sort((a, b) =>
    a.path < b.path ? -1 : 1,
  );

describe("DSG-21: a board started from a kit", () => {
  it("holds its tokens, its components and its screens, on the page asked for", async () => {
    const { boardId, projectId, otherPageId, org } = await world();
    const { status, json } = await start(boardId, {
      kit: "paper",
      locale: "fr",
      pageId: otherPageId,
    });
    expect(status).toBe(200);
    expectSuccess<DesignBroughtDTO>(json);
    expect(json.data.components).toEqual([
      "bouton",
      "champ",
      "carte",
      "pastille",
      "message",
      "navigation",
    ]);
    expect(json.data.kept).toEqual([]);
    expect(await pathsOf()).toEqual(
      ["composants", "couleurs", "textes-et-formes"].map((name) => ({
        path: `systeme-${name}.html`,
        page: otherPageId,
      })),
    );
    const { json: read } = await GET(app, `/api/v1/boards/${boardId}/design-tokens`, withAuth());
    expectSuccess<DesignTokensDTO>(read);
    expect(read.data.themes).toEqual(["dark"]);
    expect(read.data.tokens.find((token) => token.name === "--ground")).toMatchObject({
      kind: "color",
      value: "#f6f0e4",
      themes: { dark: "#1c1713" },
    });
    // No screen asks for what is not there; the tests reach no source of fonts.
    const warned = await db.select({ warnings: screens.warnings }).from(screens);
    const kinds = warned.flatMap((row) => row.warnings.map((one) => one.kind));
    expect(kinds.filter((kind) => !kind.startsWith("font_"))).toEqual([]);
    // Each is served as its address is drawn.
    const token = boardToken({ organizationId: org.id, boardId, projectId });
    for (const { path } of await pathsOf())
      expect((await serveScreensFile(boardFileUrl(token, path)))?.status).toBe(200);
    // Side by side, none over another.
    const places = await db.select({ x: screens.x, y: screens.y }).from(screens);
    expect(new Set(places.map(({ x }) => x)).size).toBe(3);
  });

  it("asked for again, gives what is missing alone and writes over nothing", async () => {
    const { boardId, projectId, link } = await world();
    const css = ":root{--ink:#123456}\n/* à nous */\n";
    await PUT(app, `/api/v1/projects/${projectId}/variables`, { css }, keyed(link));
    const mine = "<button>Le mien</button>";
    await PUT(app, `/api/v1/boards/${boardId}/parts/bouton.html`, { html: mine }, keyed(link));
    const first = await start(boardId, { kit: "plain", locale: "fr" });
    expect(first.json.data.kept).toEqual(["parts/bouton.html"]);
    expect(first.json.data.components).not.toContain("bouton");
    expect(first.json.data.tokens).not.toContain("--ink");
    const sheet = await GET<{ data: { css: string } }>(
      app,
      `/api/v1/projects/${projectId}/variables`,
      keyed(link),
    );
    expect(sheet.json.data.css.startsWith(css)).toBe(true);
    // The project has no dark theme, and is given none: no screen shows one.
    const colours = await GET<{ data: { html: string } }>(
      app,
      `/api/v1/boards/${boardId}/screens/systeme-couleurs.html`,
      keyed(link),
    );
    expect(colours.json.data.html).toContain("<h1>Couleurs</h1>");
    expect(colours.json.data.html).not.toContain("data-theme");
    const part = await GET<{ data: { html: string } }>(
      app,
      `/api/v1/boards/${boardId}/parts/bouton.html`,
      keyed(link),
    );
    expect(part.json.data.html).toBe(mine);
    const audits = await db.$count(auditLog);
    const again = await start(boardId, { kit: "plain", locale: "fr" });
    expect(again.json.data).toEqual({
      components: [],
      tokens: [],
      screens: [],
      kept: [
        "parts/bouton.html",
        "systeme-couleurs.html",
        "systeme-textes-et-formes.html",
        "systeme-composants.html",
      ],
    });
    expect(await db.$count(auditLog)).toBe(audits);
  });

  it("is refused whole to who may change the board and not its project", async () => {
    const { boardId, projectId, org } = await world();
    const guest = await insertTestUser();
    await addTestMember(org.id, guest.id, "guest");
    const [held] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, guest.id), eq(member.organizationId, org.id)));
    await db.insert(shares).values({
      organizationId: org.id,
      projectId,
      boardId,
      memberId: held?.id ?? null,
      access: "edit",
    });
    await setTestUser(guest, await createTestSession(guest.id, { activeOrganizationId: org.id }));
    const { status } = await start(boardId, { kit: "plain", locale: "en" });
    expect(status).toBeOneOf([403, 404]);
    expect(await db.$count(screenParts)).toBe(0);
    expect(await db.$count(screens)).toBe(0);
    expect(await db.$count(variablesSheets)).toBe(0);
  });

  it("leaves nothing behind when the page asked for is another board's", async () => {
    const { boardId, org } = await world();
    const other = await maquettesOf(org.id);
    const { status, json } = await start(boardId, {
      kit: "plain",
      locale: "en",
      pageId: other.pageId,
    });
    expect(status).toBe(404);
    expectFail(json, "PAGE_NOT_FOUND");
    expect(await db.$count(screenParts)).toBe(0);
    expect(await db.$count(variablesSheets)).toBe(0);
  });

  it("brings back a part the board had thrown away", async () => {
    const { boardId, link } = await world();
    await PUT(
      app,
      `/api/v1/boards/${boardId}/parts/bouton.html`,
      { html: "<b>x</b>" },
      keyed(link),
    );
    await db.update(screenParts).set({ archivedAt: new Date() });
    const { json } = await start(boardId, { kit: "plain", locale: "fr" });
    expect(json.data.components).toContain("bouton");
    const [row] = await db
      .select()
      .from(screenParts)
      .where(eq(screenParts.path, "parts/bouton.html"));
    expect(row?.archivedAt).toBeNull();
    const text = kitOf("plain", "fr").parts.get("parts/bouton.html") ?? "";
    expect(row?.fileSha256).toBe(new Bun.CryptoHasher("sha256").update(text).digest("hex"));
  });
});
