import { beforeEach, describe, expect, it } from "bun:test";
import type {
  ComponentsDTO,
  DesignLibraryDTO,
  DesignTakenDTO,
  DesignUndoneDTO,
} from "@app/types/modules/design/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { and, eq } from "drizzle-orm";
import {
  auditLog,
  boards,
  member,
  screenAssets,
  screenParts,
  shares,
  throttle,
  variablesSheets,
} from "../../../src/db/schema";
import { UPLOADS } from "../../../src/modules/screens/service/budget";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb, whileLocked } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestOrganization,
  insertTestUser,
} from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { GET, keyed, POST, PUT, withAuth, withKey } from "../../helpers/request";
import { base64, maquettesOf, ONE_PIXEL_PNG, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** DSG-22: components taken from another board, and told once their original changed. */
const app = createTestApp();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

const BUTTON = `<style>.bouton{background:var(--accent-doux)}</style><button class="bouton"><img src="assets/logo.png" alt=""><slot></slot></button>`;
const CARD = `<style>.carte{color:var(--encre)}</style><article class="carte"><cb-bouton>Voir</cb-bouton></article>`;
const ALONE = "<hr>";
const CSS = `:root{--accent:#1f7a55;--accent-doux:color-mix(in srgb, var(--accent) 20%, white);--encre:#111111;--autre:#ff0000}
[data-theme="dark"]{--encre:#eeeeee}`;

type Link = Awaited<ReturnType<typeof insertTestAgentLink>>;
type World = Awaited<ReturnType<typeof maquettesOf>>;

const image = { data: base64(ONE_PIXEL_PNG), mediaType: "image/png" };
const partOf = (link: Link, { boardId }: World, name: string, html: string, base?: string) =>
  PUT(app, `/api/v1/boards/${boardId}/parts/${name}.html`, { html, base }, keyed(link));
const sheetOf = (link: Link, { projectId }: World, css: string) =>
  PUT(app, `/api/v1/projects/${projectId}/variables`, { css }, keyed(link));

/** An owner's two projects: one whose board holds a button, a card made of it and a rule, one bare. */
async function twoProjects() {
  const { user, org } = await signInMember("owner");
  const source = await maquettesOf(org.id);
  const target = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, {
    projects: [source.projectId, target.projectId],
  });
  await sheetOf(link, source, CSS);
  await PUT(app, `/api/v1/projects/${source.projectId}/assets/logo.png`, image, keyed(link));
  await PUT(app, `/api/v1/projects/${source.projectId}/assets/autre.png`, image, keyed(link));
  for (const [name, html] of [
    ["bouton", BUTTON],
    ["carte", CARD],
    ["seul", ALONE],
  ] as const)
    expect((await partOf(link, source, name, html)).status).toBe(200);
  return { user, org, link, source, target };
}

const post = <T>(path: string, body?: object) => POST<{ data: T }>(app, path, body, withKey());
const take = ({ boardId }: World, body: object) =>
  post<DesignTakenDTO>(`/api/v1/boards/${boardId}/design-library`, body);
const undo = (id: string | null) => post<DesignUndoneDTO>(`/api/v1/design-changes/${id}/undo`);

async function library({ boardId }: World): Promise<DesignLibraryDTO> {
  const { json } = await GET(app, `/api/v1/boards/${boardId}/design-library`, withAuth());
  expectSuccess<DesignLibraryDTO>(json);
  return json.data;
}

const namesOn = async ({ boardId }: World) => {
  const { json } = await GET<{ data: ComponentsDTO }>(
    app,
    `/api/v1/boards/${boardId}/components`,
    withAuth(),
  );
  return json.data.components.map(({ name }) => name).sort();
};
const partAt = async ({ boardId }: World, name: string) =>
  (
    await db
      .select()
      .from(screenParts)
      .where(and(eq(screenParts.boardId, boardId), eq(screenParts.path, `parts/${name}.html`)))
  )[0];
const cssOf = async (link: Link, { projectId }: World) =>
  (
    await GET<{ data: { css: string } }>(
      app,
      `/api/v1/projects/${projectId}/variables`,
      keyed(link),
    )
  ).json.data.css;
const imagesOf = async ({ projectId }: World) =>
  (await db.select().from(screenAssets).where(eq(screenAssets.projectId, projectId)))
    .map((row) => row.name)
    .sort();
/** Everything a take could write. */
const written = async () => ({
  parts: await db.$count(screenParts),
  images: await db.$count(screenAssets),
  sheets: (await db.select().from(variablesSheets)).map((row) => row.fileSha256).sort(),
  audits: await db.$count(auditLog),
});

/** A guest of the organization, given `access` on some boards alone, signed in. */
async function guestOn(
  organizationId: string,
  given: readonly { world: World; access: "view" | "edit" }[],
) {
  const guest = await insertTestUser();
  await addTestMember(organizationId, guest.id, "guest");
  const [held] = await db.select({ id: member.id }).from(member).where(eq(member.userId, guest.id));
  for (const { world, access } of given)
    await db.insert(shares).values({
      organizationId,
      projectId: world.projectId,
      boardId: world.boardId,
      memberId: held?.id ?? null,
      access,
    });
  await setTestUser(
    guest,
    await createTestSession(guest.id, { activeOrganizationId: organizationId }),
  );
}

describe("DSG-22: components taken from another board", () => {
  it("come with those they use, the tokens they name and their images, and nothing else", async () => {
    const { link, source, target } = await twoProjects();
    const { status, json } = await take(target, {
      from: source.boardId,
      components: [{ name: "carte" }],
    });
    expect(status).toBe(200);
    expectSuccess<DesignTakenDTO>(json);
    expect(json.data).toEqual({
      id: null,
      components: ["bouton", "carte"],
      replaced: [],
      tokens: ["--accent", "--accent-doux", "--encre"],
      images: ["assets/logo.png"],
      kept: [],
    });
    expect(await namesOn(target)).toEqual(["bouton", "carte"]);
    // Byte for byte, in a file of its own.
    const [here, there] = [await partAt(target, "carte"), await partAt(source, "carte")];
    expect(here?.fileSha256).toBe(there?.fileSha256 ?? "");
    expect(here?.fileKey === there?.fileKey).toBe(false);
    const css = await cssOf(link, target);
    expect(css).toContain("--accent-doux: color-mix(in srgb, var(--accent) 20%, white)");
    expect(css).toContain('[data-theme="dark"]');
    expect(css).not.toContain("--autre");
    expect(await imagesOf(target)).toEqual(["logo.png"]);
    expect(await cssOf(link, source)).toBe(CSS);
    expect(await namesOn(source)).toEqual(["bouton", "carte", "seul"]);
  });

  it("wear the project's own values, and write over none of its files", async () => {
    const { link, source, target } = await twoProjects();
    const css = ":root{--accent:#123456}\n/* à nous */\n";
    await sheetOf(link, target, css);
    await partOf(link, target, "bouton", "<button>Le mien</button>");
    const mine = await partAt(target, "bouton");
    const { json } = await take(target, {
      from: source.boardId,
      components: [{ name: "carte" }, { name: "bouton" }],
    });
    expect(json.data.components).toEqual(["carte"]);
    expect(json.data.kept).toEqual(["parts/bouton.html"]);
    // The button that stays asks for nothing of what the other did.
    expect(json.data.tokens).toEqual(["--encre"]);
    expect(json.data.images).toEqual([]);
    expect((await cssOf(link, target)).startsWith(css)).toBe(true);
    expect((await partAt(target, "bouton"))?.fileSha256).toBe(mine?.fileSha256 ?? "");
    const before = await written();
    const again = await take(target, { from: source.boardId, components: [{ name: "carte" }] });
    expect(again.json.data).toMatchObject({ components: [], replaced: [], tokens: [], images: [] });
    expect(await written()).toEqual(before);
  });

  it("keep the image the project has under the same name, and say it", async () => {
    const { link, source, target } = await twoProjects();
    const other = { data: base64(new Uint8Array([...ONE_PIXEL_PNG, 0])), mediaType: "image/png" };
    await PUT(app, `/api/v1/projects/${target.projectId}/assets/logo.png`, other, keyed(link));
    const [was] = await db
      .select()
      .from(screenAssets)
      .where(eq(screenAssets.projectId, target.projectId));
    const { json } = await take(target, {
      from: source.boardId,
      components: [{ name: "bouton" }],
    });
    expect(json.data.images).toEqual([]);
    expect(json.data.kept).toEqual(["assets/logo.png"]);
    const [now] = await db
      .select()
      .from(screenAssets)
      .where(eq(screenAssets.projectId, target.projectId));
    expect(now?.fileSha256).toBe(was?.fileSha256 ?? "");
  });

  it("from a board of the same project leave its tokens and its images as they are", async () => {
    const { org, source } = await twoProjects();
    const [beside] = await db
      .insert(boards)
      .values({ organizationId: org.id, projectId: source.projectId, name: "Refonte" })
      .returning({ id: boards.id });
    const target = { ...source, boardId: beside?.id ?? "" };
    const before = await written();
    const { json } = await take(target, {
      from: source.boardId,
      components: [{ name: "carte" }],
    });
    expect(json.data).toMatchObject({
      components: ["bouton", "carte"],
      tokens: [],
      images: [],
      kept: [],
    });
    const after = await written();
    expect([after.sheets, after.images]).toEqual([before.sheets, before.images]);
  });

  it("are told once their original changed, written again as asked, and given back", async () => {
    const { link, source, target } = await twoProjects();
    await take(target, { from: source.boardId, components: [{ name: "carte" }] });
    expect((await library(target)).changed).toEqual([]);
    const taken = await partAt(target, "bouton");
    await partOf(link, source, "bouton", BUTTON.replace("bouton{", "bouton{padding:8px;"));
    expect((await library(target)).changed).toEqual([
      {
        name: "bouton",
        sha256: taken?.fileSha256 ?? "",
        edited: false,
        from: { id: source.boardId, name: "Maquettes app" },
      },
    ]);
    // Asked for without a word of the file here, it stays.
    const kept = await take(target, { from: source.boardId, components: [{ name: "bouton" }] });
    expect(kept.json.data.kept).toEqual(["parts/bouton.html"]);
    expect((await partAt(target, "bouton"))?.fileSha256).toBe(taken?.fileSha256 ?? "");
    const { json } = await take(target, {
      from: source.boardId,
      components: [{ name: "bouton", over: taken?.fileSha256 }],
    });
    expect(json.data).toMatchObject({ components: [], replaced: ["bouton"], kept: [] });
    expect((await partAt(target, "bouton"))?.fileSha256).toBe(
      (await partAt(source, "bouton"))?.fileSha256 ?? "",
    );
    expect((await library(target)).changed).toEqual([]);
    const undone = await undo(json.data.id);
    expect(undone.json.data.files).toEqual(["parts/bouton.html"]);
    expect((await partAt(target, "bouton"))?.fileSha256).toBe(taken?.fileSha256 ?? "");
  });

  it("say they were changed here too, and are written over from the file seen alone", async () => {
    const { link, source, target } = await twoProjects();
    await take(target, { from: source.boardId, components: [{ name: "seul" }] });
    const seen = await partAt(target, "seul");
    const mine = await partOf(link, target, "seul", "<hr class='mien'>", seen?.fileSha256);
    expect(mine.status).toBe(200);
    await partOf(link, source, "seul", "<hr class='leur'>");
    const [told] = (await library(target)).changed;
    expect(told).toMatchObject({ name: "seul", edited: true });
    const before = await written();
    const { status, json } = await take(target, {
      from: source.boardId,
      components: [{ name: "seul", over: seen?.fileSha256 }],
    });
    expect(status).toBe(412);
    expectFail(json, "REVISION_CHANGED");
    expect(await written()).toEqual(before);
    const sure = await take(target, {
      from: source.boardId,
      components: [{ name: "seul", over: told?.sha256 }],
    });
    expect(sure.json.data.replaced).toEqual(["seul"]);
  });
});

describe("DSG-22: components taken onto a project that has its own", () => {
  const DARK = `:root{--papier:#fff}\n[data-theme="dark"]{--papier:#000}\n`;

  it("are worth their own in its dark theme too", async () => {
    const { link, source, target } = await twoProjects();
    await sheetOf(link, target, DARK);
    const { status } = await take(target, {
      from: source.boardId,
      components: [{ name: "carte" }],
    });
    expect(status).toBe(200);
    const css = await cssOf(link, target);
    expect(css.startsWith(DARK)).toBe(true);
    // The two weigh the same: the theme's stands after.
    expect(css.lastIndexOf("--encre: #eeeeee")).toBeGreaterThan(
      css.lastIndexOf("--encre: #111111"),
    );
  });

  it("keep its value of a token, and tell of one that differs", async () => {
    const { link, source, target } = await twoProjects();
    const css = ":root{--accent:#1f7a55;--accent-doux:#cdeee0;--encre:#111111}\n";
    await sheetOf(link, target, css);
    const { json } = await take(target, {
      from: source.boardId,
      components: [{ name: "carte" }],
    });
    expect(json.data).toMatchObject({ tokens: [], kept: ["--accent-doux"] });
    expect(await cssOf(link, target)).toBe(css);
  });

  it("ask nothing of the project for what its own tokens are made of", async () => {
    const { org, link, source, target } = await twoProjects();
    // The button's soft accent is its own, which names no `--accent`.
    await sheetOf(link, target, ":root{--accent-doux:#cdeee0}");
    await PUT(app, `/api/v1/projects/${target.projectId}/assets/logo.png`, image, keyed(link));
    await guestOn(org.id, [
      { world: target, access: "edit" },
      { world: source, access: "view" },
    ]);
    const { status, json } = await take(target, {
      from: source.boardId,
      components: [{ name: "bouton" }],
    });
    expect(status).toBe(200);
    expect(json.data).toMatchObject({ components: ["bouton"], tokens: [], images: [] });
  });
});

describe("DSG-22: what a taken component is known by", () => {
  const BOLD = BUTTON.replace("bouton{", "bouton{font-weight:700;");
  const nameOnly = async (world: World) =>
    (await library(world)).changed.map(({ name, edited }) => ({ name, edited }));

  it("is what it uses as its file says, though no reading of the file is kept", async () => {
    const { source, target } = await twoProjects();
    // As after a version was restored.
    await db
      .update(screenParts)
      .set({ loads: null })
      .where(eq(screenParts.boardId, source.boardId));
    const { json } = await take(target, {
      from: source.boardId,
      components: [{ name: "carte" }],
    });
    expect(json.data).toMatchObject({
      components: ["bouton", "carte"],
      tokens: ["--accent", "--accent-doux", "--encre"],
      images: ["assets/logo.png"],
    });
  });

  it("is told behind again once its update is undone, and not said to be changed here", async () => {
    const { link, source, target } = await twoProjects();
    await take(target, { from: source.boardId, components: [{ name: "bouton" }] });
    const taken = await partAt(target, "bouton");
    await partOf(link, source, "bouton", BOLD);
    const { json } = await take(target, {
      from: source.boardId,
      components: [{ name: "bouton", over: taken?.fileSha256 }],
    });
    expect(await nameOnly(target)).toEqual([]);
    expect((await undo(json.data.id)).status).toBe(200);
    expect(await nameOnly(target)).toEqual([{ name: "bouton", edited: false }]);
  });

  it("is a person's own again once what was written over it is undone", async () => {
    const { link, source, target } = await twoProjects();
    await partOf(link, target, "seul", "<hr class='mien'>");
    const mine = await partAt(target, "seul");
    const { json } = await take(target, {
      from: source.boardId,
      components: [{ name: "seul", over: mine?.fileSha256 }],
    });
    expect(json.data.replaced).toEqual(["seul"]);
    await undo(json.data.id);
    await partOf(link, source, "seul", "<hr class='leur'>");
    expect(await nameOnly(target)).toEqual([]);
  });

  it("is what a restored version holds, taken before or never", async () => {
    const { link, source, target } = await twoProjects();
    const restore = async (version: string) =>
      expect((await post(`/api/v1/versions/${version}/restore`)).status).toBe(200);
    const kept = async (name: string) =>
      (await post<{ id: string }>(`/api/v1/boards/${target.boardId}/versions`, { name })).json.data
        .id;
    await partOf(link, target, "bouton", "<button>Le mien</button>");
    const own = await kept("À moi");
    const over = async () => (await partAt(target, "bouton"))?.fileSha256;
    const update = async () =>
      take(target, {
        from: source.boardId,
        components: [{ name: "bouton", over: await over() }],
      });
    await update();
    const first = await kept("Pris");
    await partOf(link, source, "bouton", BOLD);
    await update();
    expect(await nameOnly(target)).toEqual([]);
    await restore(first);
    expect(await nameOnly(target)).toEqual([{ name: "bouton", edited: false }]);
    await restore(own);
    expect(await nameOnly(target)).toEqual([]);
  });
});

describe("DSG-22: what a take holds up", () => {
  it("waits on no write of the board it takes from, which may be taking from this one", async () => {
    const { source, target } = await twoProjects();
    const { status } = await whileLocked(
      (tx) => tx`select id from board where id = ${source.boardId} for update`,
      () => take(target, { from: source.boardId, components: [{ name: "carte" }] }),
      { waiters: 0 },
    );
    expect(status).toBe(200);
  });

  it("counts each image in what an organization places, however light", async () => {
    const { org, link, source, target } = await twoProjects();
    const both = `<img src="assets/logo.png" alt=""><img src="assets/autre.png" alt="">`;
    await partOf(link, source, "images", both);
    const { json } = await take(target, { from: source.boardId, components: [{ name: "images" }] });
    expect(json.data.images).toHaveLength(2);
    const [spent] = await db
      .select()
      .from(throttle)
      .where(eq(throttle.key, UPLOADS.placedKey(org.id)));
    expect(spent?.count).toBe(1000);
  });
});

describe("DSG-22: who may take what", () => {
  it("tells of the boards that hold components and that the caller may look at, alone", async () => {
    const { org, source, target } = await twoProjects();
    const row = {
      id: source.boardId,
      name: "Maquettes app",
      project: "Pomelo",
      components: 3,
    };
    expect((await library(target)).boards).toEqual([row]);
    // Itself, and one that holds none, are left out.
    expect((await library(source)).boards).toEqual([]);
    await guestOn(org.id, [{ world: target, access: "edit" }]);
    expect((await library(target)).boards).toEqual([]);
    await guestOn(org.id, [
      { world: target, access: "edit" },
      { world: source, access: "view" },
    ]);
    expect((await library(target)).boards).toEqual([row]);
  });

  it("gives nothing of a board out of the caller's sight, nor a word of its changes", async () => {
    const { org, link, source, target } = await twoProjects();
    await take(target, { from: source.boardId, components: [{ name: "seul" }] });
    await partOf(link, source, "seul", "<hr class='leur'>");
    expect((await library(target)).changed).toHaveLength(1);
    await guestOn(org.id, [{ world: target, access: "edit" }]);
    expect((await library(target)).changed).toEqual([]);
    const before = await written();
    const { status, json } = await take(target, {
      from: source.boardId,
      components: [{ name: "bouton" }],
    });
    expect(status).toBe(404);
    expectFail(json, "BOARD_NOT_FOUND");
    expect(await written()).toEqual(before);
  });

  it("gives nothing of another organization's board, even to who belongs to both", async () => {
    const { user, source } = await twoProjects();
    const elsewhere = await insertTestOrganization(user.id);
    const target = await maquettesOf(elsewhere.id);
    await setTestUser(
      user,
      await createTestSession(user.id, { activeOrganizationId: elsewhere.id }),
    );
    expect((await library(target)).boards).toEqual([]);
    const { status, json } = await take(target, {
      from: source.boardId,
      components: [{ name: "seul" }],
    });
    expect(status).toBe(404);
    expectFail(json, "BOARD_NOT_FOUND");
    expect(await namesOn(target)).toEqual([]);
  });

  it("gives nothing of a board thrown away, of itself, or of a name it lacks", async () => {
    const { source, target } = await twoProjects();
    const lacking = await take(target, {
      from: source.boardId,
      components: [{ name: "seul" }, { name: "absent" }],
    });
    expect(lacking.status).toBe(404);
    expectFail(lacking.json, "PART_NOT_FOUND");
    const own = await take(source, { from: source.boardId, components: [{ name: "seul" }] });
    expect(own.status).toBe(400);
    expectFail(own.json, "VALIDATION_ERROR");
    await db.update(boards).set({ archivedAt: new Date() }).where(eq(boards.id, source.boardId));
    expect((await library(target)).boards).toEqual([]);
    const gone = await take(target, { from: source.boardId, components: [{ name: "seul" }] });
    expect(gone.status).toBe(404);
    expectFail(gone.json, "BOARD_NOT_FOUND");
    expect(await namesOn(target)).toEqual([]);
  });

  it("is refused whole to who may change the board and not its project, unless the project gains nothing", async () => {
    const { org, source, target } = await twoProjects();
    await guestOn(org.id, [
      { world: target, access: "edit" },
      { world: source, access: "view" },
    ]);
    const before = await written();
    const { status } = await take(target, {
      from: source.boardId,
      components: [{ name: "bouton" }],
    });
    expect(status).toBeOneOf([403, 404]);
    expect(await written()).toEqual(before);
    const { json } = await take(target, { from: source.boardId, components: [{ name: "seul" }] });
    expect(json.data.components).toEqual(["seul"]);
  });

  it("is refused to who may only look at the board", async () => {
    const { org, source, target } = await twoProjects();
    await guestOn(org.id, [
      { world: target, access: "view" },
      { world: source, access: "edit" },
    ]);
    const { status, json } = await take(target, {
      from: source.boardId,
      components: [{ name: "seul" }],
    });
    expect(status).toBe(403);
    expectFail(json, "FORBIDDEN");
    expect(await namesOn(target)).toEqual([]);
  });

  it("counts the images it brings in what the organization may hold", async () => {
    const { source, target } = await twoProjects();
    // Room for the files alone: the image, told a gigabyte, passes what is left.
    await db
      .update(screenAssets)
      .set({ sizeBytes: 1_000_000_000 })
      .where(eq(screenAssets.name, "logo.png"));
    await db
      .update(screenAssets)
      .set({ sizeBytes: SCREEN_LIMITS.boundBytes - 1_500_000_000 })
      .where(eq(screenAssets.name, "autre.png"));
    const before = await written();
    const { status, json } = await take(target, {
      from: source.boardId,
      components: [{ name: "bouton" }],
    });
    expect(status).toBe(403);
    expectFail(json, "ORGANIZATION_BOUNDS_REACHED");
    expect(await written()).toEqual(before);
  });
});
