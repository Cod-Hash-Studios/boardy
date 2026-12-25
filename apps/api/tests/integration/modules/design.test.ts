import { beforeEach, describe, expect, it } from "bun:test";
import type {
  ComponentChangedDTO,
  ComponentDetailDTO,
  ComponentsDTO,
  DeliveryChangesDTO,
  DeliveryDTO,
  DesignChangeResultDTO,
  DesignCheckDTO,
  DesignCodeDTO,
  DesignPreviewDTO,
  DesignSurveyDTO,
  DesignTokensDTO,
  DesignUndoneDTO,
  TokenFilesDTO,
  TokensChangedDTO,
  TokensImportedDTO,
} from "@app/types/modules/design/dto";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq } from "drizzle-orm";
import {
  auditLog,
  boardVersions,
  designChanges,
  screenParts,
  screens,
  variablesSheets,
} from "../../../src/db/schema";
import { fillLoads } from "../../../src/modules/screens/maintenance";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, signInBeside, signInMember } from "../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../helpers/db";
import { INK_LINE, SHOP, shopOn } from "../../helpers/design";
import { insertTestAgentLink, insertTestZone } from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { sendsJobs } from "../../helpers/jobs";
import { GET, keyed, POST, PUT, withAuth, withKey } from "../../helpers/request";
import { maquettesOf, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { designIsolation } from "./design.isolation";

const app = createTestApp();

// A screen written enqueues its drawing in its transaction.
sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

/** An owner on Maquettes app, the shop's two screens and their part on it. */
async function shop() {
  const { user, org } = await signInMember("owner");
  const world = await maquettesOf(org.id);
  const link = await shopOn(app, user.id, org.id, world);
  return { ...world, user, org, link };
}

const surveyed = async (boardId: string, query = "") => {
  const { status, json } = await GET(
    app,
    `/api/v1/boards/${boardId}/design-survey${query}`,
    withAuth(),
  );
  expect(status).toBe(200);
  expectSuccess<DesignSurveyDTO>(json);
  return json.data;
};

describe("DSG-01: the survey", () => {
  it("reads the board's screens and their parts, and says each value and where it stands", async () => {
    const { boardId } = await shop();
    const survey = await surveyed(boardId);
    expect(survey.files).toEqual(["cart.html", "home.html", "parts/nav.html"]);
    expect(survey.beyond).toEqual([]);
    expect(survey.distinct).toEqual({ color: 6, size: 5, radius: 2 });
    expect(survey.groups[0]).toMatchObject({ token: "--green-750", uses: 6, translucent: 1 });
    expect(survey.blocks[0]).toMatchObject({ name: "Demander une démo", uses: 3 });
  });

  it("reads the screens named, a section's or a page's alone, and names who else shows their parts", async () => {
    const { boardId, org, pageId, otherPageId } = await shop();
    const named = await surveyed(boardId, "?screens=home.html");
    expect(named.files).toEqual(["home.html", "parts/nav.html"]);
    expect(named.beyond).toEqual(["cart.html"]);
    const section = await insertTestZone(org.id, pageId, { name: "Achat", w: 900, h: 900 });
    await db.update(screens).set({ parentNodeId: section }).where(eq(screens.path, "cart.html"));
    expect((await surveyed(boardId, `?section=${section}`)).files).toEqual([
      "cart.html",
      "parts/nav.html",
    ]);
    expect((await surveyed(boardId, `?page=${pageId}`)).files).toHaveLength(3);
    expect((await surveyed(boardId, `?page=${otherPageId}`)).files).toEqual([]);
  });

  it("keeps the project's own tokens", async () => {
    const { boardId, projectId, link } = await shop();
    await PUT(
      app,
      `/api/v1/projects/${projectId}/variables`,
      { css: ":root{--ink:#10241b}" },
      keyed(link),
    );
    expect((await surveyed(boardId)).groups[0]).toMatchObject({ token: "--ink", known: true });
  });

  it("refuses a page, a section or a screen the board does not hold", async () => {
    const { boardId } = await shop();
    const none = crypto.randomUUID();
    for (const [query, code] of [
      [`page=${none}`, "PAGE_NOT_FOUND"],
      [`section=${none}`, "SECTION_NOT_FOUND"],
      ["screens=nope.html", "SCREEN_NOT_FOUND"],
    ] as const) {
      const { status, json } = await GET(
        app,
        `/api/v1/boards/${boardId}/design-survey?${query}`,
        withAuth(),
      );
      expect(status).toBe(404);
      expectFail(json, code);
    }
    const bad = await GET(app, `/api/v1/boards/${boardId}/design-survey?screens=../a`, withAuth());
    expectFail(bad.json, "VALIDATION_ERROR");
  });

  it("refuses more than one survey reads, before any file is", async () => {
    const { boardId } = await shop();
    await db.update(screens).set({ sizeBytes: 7_000_000 });
    const { requests } = startScreensStore();
    const before = requests.length;
    const { status, json } = await GET(app, `/api/v1/boards/${boardId}/design-survey`, withAuth());
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
    expect(requests).toHaveLength(before);
  });

  it("takes as many statements for one screen as for all", async () => {
    const { boardId } = await shop();
    // The first request of a session notes its day of use, once.
    await surveyed(boardId);
    const one = await countStatements(() => surveyed(boardId, "?screens=home.html"));
    const all = await countStatements(() => surveyed(boardId, "?screens=home.html,cart.html"));
    expect(all).toEqual(one);
  });
});

type Link = Awaited<ReturnType<typeof shopOn>>;

/** A file of the board as it is served to an agent. */
async function fileAt(boardId: string, path: string, link: Link): Promise<string> {
  const at = path.startsWith("parts/") ? path : `screens/${path}`;
  const { json } = await GET<{ data: { html: string } }>(
    app,
    `/api/v1/boards/${boardId}/${at}`,
    keyed(link),
  );
  return json.data.html;
}
const filesAt = async (boardId: string, link: Link) =>
  new Map(
    await Promise.all(
      [...SHOP.keys()].map(async (path) => [path, await fileAt(boardId, path, link)] as const),
    ),
  );

async function change(boardId: string, link: Link, body: object = { lines: [INK_LINE] }) {
  const { status, json } = await POST(
    app,
    `/api/v1/boards/${boardId}/design-changes`,
    body,
    keyed(link),
  );
  return { status, json };
}

async function changed(boardId: string, link: Link, body?: object) {
  const { status, json } = await change(boardId, link, body);
  expect(status).toBe(200);
  expectSuccess<DesignChangeResultDTO>(json);
  return json.data;
}

const undo = (id: string | null, link: Link) =>
  POST(app, `/api/v1/design-changes/${id}/undo`, undefined, keyed(link));

describe("DSG-02, DSG-03: tokens put in the files, and taken back", () => {
  it("rewrites the files as one change, draws each screen again once, and gives them back byte for byte", async () => {
    const { boardId, projectId, link } = await shop();
    const before = await filesAt(boardId, link);
    expect(before).toEqual(new Map(SHOP));
    const revisions = async () =>
      new Map(
        (
          await db.select({ path: screens.path, revision: screens.contentRevision }).from(screens)
        ).map((row) => [row.path, row.revision]),
      );
    const revisionsBefore = await revisions();
    const made = await changed(boardId, link);
    expect(made).toEqual({
      id: expect.any(String),
      tokens: [{ token: "--ink", uses: 5, added: true }],
      files: ["cart.html", "home.html", "parts/nav.html"],
      skipped: [],
    });
    expect((await surveyed(boardId)).last).toMatchObject({ id: made.id, files: 3 });
    const now = await filesAt(boardId, link);
    expect(now.get("home.html")).toContain("background:var(--ink)");
    expect(now.get("parts/nav.html")).toStartWith('<nav style="color:var(--ink)">');
    for (const [path, revision] of await revisions())
      expect(revision).toBe((revisionsBefore.get(path) ?? 0) + 1);
    const sheet = await GET<{ data: { css: string } }>(
      app,
      `/api/v1/projects/${projectId}/variables`,
      keyed(link),
    );
    expect(sheet.json.data.css).toBe(":root {\n  --ink: #10241b;\n}\n");

    const back = await undo(made.id, link);
    expect(back.status).toBe(200);
    expectSuccess<DesignUndoneDTO>(back.json);
    expect(back.json.data).toEqual({ files: made.files, kept: [] });
    expect(await filesAt(boardId, link)).toEqual(before);
    expect((await surveyed(boardId)).last).toBeNull();
    const again = await undo(made.id, link);
    expect(again.status).toBe(409);
    expectFail(again.json, "CONFLICT");
  });

  it("gives back a file that opens with a byte order mark, the mark with it", async () => {
    const { boardId, link } = await shop();
    const html = `\uFEFF${SHOP.get("home.html")}`;
    await PUT(app, `/api/v1/boards/${boardId}/screens/home.html`, { html }, keyed(link));
    const sha = async () =>
      (await db.select().from(screens).where(eq(screens.path, "home.html")))[0]?.fileSha256;
    const before = await sha();
    const { id } = await changed(boardId, link);
    expect(await sha()).not.toBe(before);
    expect((await undo(id, link)).status).toBe(200);
    expect(await sha()).toBe(before);
  });

  it("undoes around what was written since, a link to the sheet kept where something asks for it", async () => {
    const { boardId, link } = await shop();
    const { id } = await changed(boardId, link);
    const nav = `<nav style="color:var(--ink)">Pomelo, autrement</nav>`;
    await PUT(app, `/api/v1/boards/${boardId}/parts/nav.html`, { html: nav }, keyed(link));
    const { json } = await undo(id, link);
    expectSuccess<DesignUndoneDTO>(json);
    expect(json.data).toEqual({ files: ["cart.html", "home.html"], kept: ["parts/nav.html"] });
    const now = await filesAt(boardId, link);
    expect(now.get("parts/nav.html")).toBe(nav);
    expect(now.get("home.html")).toBe(
      (SHOP.get("home.html") ?? "").replace(
        "<head>",
        '<head><link rel="stylesheet" href="variables.css">',
      ),
    );
  });

  it("changes a section's or some screens alone, and leaves a part shown elsewhere", async () => {
    const { boardId, link } = await shop();
    const made = await changed(boardId, link, { screens: ["home.html"], lines: [INK_LINE] });
    expect(made.files).toEqual(["home.html"]);
    expect(made.skipped).toEqual([{ path: "parts/nav.html", why: "shown_elsewhere" }]);
    const now = await filesAt(boardId, link);
    expect(now.get("cart.html")).toBe(SHOP.get("cart.html"));
  });

  it("does nothing, and keeps nothing, when no file holds the value", async () => {
    const { boardId, link } = await shop();
    const audits = await db.$count(auditLog);
    const lines = [{ token: "--sun", value: "#fcc419" }];
    expect(await changed(boardId, link, { lines })).toEqual({
      id: null,
      tokens: [{ token: "--sun", uses: 0, added: false }],
      files: [],
      skipped: [],
    });
    expect(await db.$count(designChanges)).toBe(0);
    expect(await db.$count(auditLog)).toBe(audits);
  });

  it("refuses a name held for another value, a value of another kind, and writes nothing", async () => {
    const { boardId, link } = await shop();
    const css = await changed(boardId, link);
    expect(css.id).not.toBeNull();
    const taken = await change(boardId, link, {
      lines: [{ ...INK_LINE, value: "#fff", from: [] }],
    });
    expect(taken.status).toBe(409);
    expectFail(taken.json, "CONFLICT");
    for (const line of [
      { ...INK_LINE, value: "14px" },
      { ...INK_LINE, token: "--ink}body{display:none" },
    ])
      expectFail((await change(boardId, link, { lines: [line] })).json, "VALIDATION_ERROR");
    expect(await db.$count(designChanges)).toBe(1);
  });

  it("changes nothing at all once one file cannot be kept", async () => {
    const { boardId, link } = await shop();
    // Within what a screen holds as it stands, past it once it loads the sheet.
    const full = `${SHOP.get("home.html")}${" ".repeat(SCREEN_LIMITS.htmlBytes - Buffer.byteLength(SHOP.get("home.html") ?? "") - 5)}`;
    await PUT(app, `/api/v1/boards/${boardId}/screens/home.html`, { html: full }, keyed(link));
    const before = await filesAt(boardId, link);
    const { json } = await change(boardId, link);
    expectFail(json, "FILE_TOO_LARGE");
    expect(await filesAt(boardId, link)).toEqual(before);
    expect(await db.$count(designChanges)).toBe(0);
    expect(await db.$count(variablesSheets)).toBe(0);
  });
});

describe("DSG-04, DSG-05: the sheet's tokens, and the files held to them", () => {
  const read = async <T>(boardId: string, what: string) => {
    const { status, json } = await GET(app, `/api/v1/boards/${boardId}/${what}`, withAuth());
    expect(status).toBe(200);
    expectSuccess<T>(json);
    return json.data;
  };

  it("gives none without a sheet, then each with its kind and its themes", async () => {
    const { boardId, projectId, link } = await shop();
    expect(await read<DesignTokensDTO>(boardId, "design-tokens")).toEqual({
      themes: [],
      tokens: [],
      sha256: null,
      editable: true,
    });
    expect(await read<DesignCheckDTO>(boardId, "design-check?files=home.html")).toEqual({
      files: [],
    });
    await PUT(
      app,
      `/api/v1/projects/${projectId}/variables`,
      { css: `:root{--ink:#10241b}[data-theme="dark"]{--ink:#fff}` },
      keyed(link),
    );
    expect(await read<DesignTokensDTO>(boardId, "design-tokens")).toEqual({
      themes: ["dark"],
      tokens: [{ name: "--ink", kind: "color", value: "#10241b", themes: { dark: "#fff" } }],
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      editable: true,
    });
    // The part a screen includes is judged when it is named, one that stands no longer never.
    expect(await read<DesignCheckDTO>(boardId, "design-check?files=cart.html,gone.html")).toEqual({
      files: [
        {
          path: "cart.html",
          held: [
            {
              token: "--ink",
              values: [
                { value: "#0e2219", uses: 1 },
                { value: "#10241b", uses: 1 },
              ],
            },
          ],
          faults: [],
          redrawn: [],
        },
      ],
    });
    const part = await read<DesignCheckDTO>(boardId, "design-check?files=parts/nav.html");
    expect(part.files.map((file) => file.path)).toEqual(["parts/nav.html"]);
  });

  it("DSG-07: tells what a file asks of a component that is not there", async () => {
    const { boardId, link } = await shop();
    const write = (at: string, html: string) =>
      PUT(app, `/api/v1/boards/${boardId}/${at}`, { html }, keyed(link));
    await write(
      "parts/bouton.html",
      `<script type="application/json" data-cb-component>{"settings":{"ton":{"values":["vif"]}}}</script><button><slot></slot></button>`,
    );
    await write("screens/a.html", `<p><cb-bouton ton="doux">A</cb-bouton><cb-rien/></p>`);
    expect(await read<DesignCheckDTO>(boardId, "design-check?files=a.html")).toEqual({
      files: [
        {
          path: "a.html",
          held: [],
          faults: [
            {
              component: "parts/bouton.html",
              fault: "unknown_value",
              name: "ton",
              value: "doux",
              takes: ["vif"],
            },
            { component: "parts/rien.html", fault: "missing" },
          ],
          redrawn: [],
        },
      ],
    });
  });

  it("DSG-08: tells a part drawn again, and gives a block the part it is", async () => {
    const { boardId, link } = await shop();
    const write = (at: string, html: string) =>
      PUT(app, `/api/v1/boards/${boardId}/${at}`, { html }, keyed(link));
    expect((await surveyed(boardId)).blocks[0]).toMatchObject({
      component: "parts/btn.html",
      known: false,
    });
    await write(
      "parts/bouton.html",
      "<style>.btn{color:red}</style><button class='btn'><slot></slot></button>",
    );
    const { files } = await read<DesignCheckDTO>(
      boardId,
      "design-check?files=home.html,cart.html,parts/bouton.html",
    );
    expect(files).toEqual([
      {
        path: "home.html",
        held: [],
        faults: [],
        redrawn: [{ component: "parts/bouton.html", uses: 1 }],
      },
    ]);
  });

  it("DSG-09: lists the components, their settings and places, and shows them side by side", async () => {
    const { boardId, projectId, link } = await shop();
    const write = (at: string, html: string) =>
      PUT(app, `/api/v1/boards/${boardId}/${at}`, { html }, keyed(link));
    const bouton = (label: string) =>
      `<script type="application/json" data-cb-component>{"settings":{"ton":{"values":["vif","doux"],"default":"vif"}},"states":["hover"]}</script><button>${label}<slot name="icone"></slot><slot></slot></button>`;
    await write("parts/bouton.html", bouton("!"));
    await write("parts/pied.html", "<footer><cb-bouton>Aller</cb-bouton></footer>");
    await write("screens/a.html", "<p><cb-pied></cb-pied></p>");
    const list = async () =>
      (await read<ComponentsDTO>(boardId, "components")).components.map((one) => ({
        ...one,
        screens: one.screens.map((screen) => screen.path),
      }));
    const [first, nav, pied] = await list();
    expect(first).toEqual({
      path: "parts/bouton.html",
      name: "bouton",
      settings: [{ name: "ton", values: ["vif", "doux"], default: "vif", once: [] }],
      states: ["hover"],
      slots: ["icone"],
      words: true,
      code: null,
      faults: [],
      url: expect.any(String),
      screens: ["a.html"],
    });
    expect(nav?.screens).toEqual(["cart.html", "home.html"]);
    expect(pied).toMatchObject({ settings: [], states: [], words: false, screens: ["a.html"] });

    const page = async (url = "") => {
      const answer = await serveScreensFile(url);
      return { answer, html: new TextDecoder().decode(answer?.body) };
    };
    const { answer, html } = await page(first?.url);
    expect(answer?.headers["Content-Security-Policy"]).toStartWith("sandbox allow-scripts;");
    expect(html.match(/<button data-ton="vif"/g)).toHaveLength(2);
    expect(html).toContain('<button data-ton="vif" data-state="hover">!Bouton</button>');
    // What `#alone` shows by itself: one place alone bears that name.
    expect(html.match(/id="alone"/g)).toHaveLength(1);

    // Changed, whoever shows it is shown at another address.
    await write("parts/bouton.html", bouton("?"));
    const [, , after] = await list();
    expect(after?.url).not.toBe(pied?.url);
    expect((await page(after?.url)).html).toContain("?Aller</button>");
    expect((await page(first?.url.replace("~bouton", "~rien"))).answer).toBeNull();

    // So is a colour of the sheet, which the page loads.
    const css = { css: ":root{--ink:#10241b}" };
    await PUT(app, `/api/v1/projects/${projectId}/variables`, css, keyed(link));
    const versionOf = (url = "") => new URL(url).searchParams.get("v");
    const [, , sheeted] = await list();
    expect(versionOf(sheeted?.url)).not.toBe(versionOf(after?.url));
  });

  it("DSG-14: gives a screen as code, its tokens as files, and neither for a file that is not there", async () => {
    const { boardId, projectId, link } = await shop();
    await PUT(
      app,
      `/api/v1/projects/${projectId}/variables`,
      { css: ":root{--ink:#10241b}" },
      keyed(link),
    );
    const { react } = await read<DesignCodeDTO>(boardId, "design-code?file=home.html");
    expect(react).toContain('<a className="bg-ink text-white rounded-full text-[14px]">');
    expect(react).toContain("<Nav />");
    expect(await read<TokenFilesDTO>(boardId, "design-tokens/files")).toEqual({
      css: ":root{--ink:#10241b}",
      tailwind: "@theme {\n  --color-ink: #10241b;\n}\n",
      json: expect.stringContaining('"ink"'),
    });
    for (const [file, code] of [
      ["rien.html", "SCREEN_NOT_FOUND"],
      ["parts/rien.html", "PART_NOT_FOUND"],
      ["home.html&at=999", "VALIDATION_ERROR"],
    ] as const) {
      const { json } = await GET(
        app,
        `/api/v1/boards/${boardId}/design-code?file=${file}`,
        withAuth(),
      );
      expectFail(json, code);
    }
  });

  it("refuses a path that is no file's", async () => {
    const { boardId } = await shop();
    for (const files of ["parts/../a", "variables.css", ""]) {
      const { json } = await GET(
        app,
        `/api/v1/boards/${boardId}/design-check?files=${files}`,
        withAuth(),
      );
      expectFail(json, "VALIDATION_ERROR");
    }
  });
});

describe("DSG-24: tokens brought from a file", () => {
  const CSS = `:root{--ink:#10241b}\n[data-theme="dark"]{--ink:#fff}\n.card{color:red}\n`;
  const TEXT = `@import "https://evil.test/a.css";
    @theme { --ink: #111111; --sol: #ffffff; --logo: url(https://evil.test/a.png) }
    .dark { --sol: #000000 }`;
  const setUp = async (css: string | null = CSS) => {
    const made = await shop();
    const { boardId, projectId, link } = made;
    const sheet = `/api/v1/projects/${projectId}/variables`;
    if (css !== null) await PUT(app, sheet, { css }, keyed(link));
    const bring = (body: object, options = withKey()) =>
      POST<{ data: TokensImportedDTO }>(
        app,
        `/api/v1/boards/${boardId}/design-tokens/imports`,
        body,
        options,
      );
    const read = async () =>
      (await GET<{ data?: { css: string } }>(app, sheet, keyed(link))).json.data?.css;
    return { ...made, bring, read };
  };

  it("tells first what it would add, change and leave, then writes that as one change, undone byte for byte", async () => {
    const { bring, read, link } = await setUp();
    const shown = await bring({ text: TEXT });
    expect(shown.status).toBe(200);
    const { id, sha256, ...told } = shown.json.data;
    expect(id).toBeNull();
    expect(told).toEqual({
      added: [{ name: "--sol", kind: "color", value: "#ffffff", themes: { dark: "#000000" } }],
      changed: [{ name: "--ink", kind: "color", theme: null, before: "#10241b", after: "#111111" }],
      ignored: [{ name: "--logo", theme: null, why: "value" }],
      counts: { added: 1, changed: 1, ignored: 1, same: 0 },
    });
    expect(await read()).toBe(CSS);
    expect(await db.$count(designChanges)).toBe(0);

    const made = await bring({ text: TEXT, sha256 });
    expect(made.json.data).toMatchObject(told);
    const css = await read();
    expect(css?.startsWith(CSS.replace("#10241b", "#111111"))).toBe(true);
    expect(css).toContain("--sol: #ffffff");
    expect(css).not.toMatch(/evil|@import|url\(/);
    // Shown over a sheet that is no more: refused, nothing written twice.
    expectFail((await bring({ text: TEXT, sha256 })).json, "REVISION_CHANGED");
    const back = await undo(made.json.data.id, link);
    expect(back.status).toBe(200);
    expect(await read()).toBe(CSS);
  });

  it("gives a project without a sheet its first, by an agent as by a person", async () => {
    const { bring, read, link, projectId } = await setUp(null);
    await db.delete(variablesSheets).where(eq(variablesSheets.projectId, projectId));
    const text = JSON.stringify({ ink: { $type: "color", $value: "#101010" } });
    const shown = await bring({ text }, keyed(link));
    expect(shown.json.data.sha256).toBeNull();
    const made = await bring({ text, sha256: null }, keyed(link));
    expect(made.json.data.id).not.toBeNull();
    // Shown over no sheet, and one is there since.
    expectFail((await bring({ text, sha256: null }, keyed(link))).json, "REVISION_CHANGED");
    const css = ":root {\n  --ink: #101010;\n}\n";
    expect(await read()).toBe(css);
    // Undone, an empty sheet is left, and the same asked over it brings the same.
    await undo(made.json.data.id, link);
    expect(await read()).toBe("");
    const sha256 = new Bun.CryptoHasher("sha256").update("").digest("hex");
    const again = await bring({ text, sha256 }, keyed(link));
    expect(again.json.data.sha256).toBe(made.json.data.sha256);
    expect(await read()).toBe(css);
  });

  it("refuses a text that is no file of tokens, one too large, and who may not change the project", async () => {
    const { bring, read, boardId, user, org } = await setUp();
    expectFail((await bring({ text: "{ nope" })).json, "VALIDATION_ERROR");
    expectFail((await bring({ text: "a\u0000b" })).json, "VALIDATION_ERROR");
    const large = "x".repeat(DESIGN_LIMITS.importBytes + 1);
    expectFail((await bring({ text: large })).json, "VALIDATION_ERROR");
    expectFail((await bring({ text: large.repeat(3) })).json, "FILE_TOO_LARGE");
    // Not even told, since they could write none of it.
    const link = await insertTestAgentLink(user.id, org.id, { boards: [boardId] });
    expect((await bring({ text: TEXT }, keyed(link))).status).toBeOneOf([403, 404]);
    expect(await read()).toBe(CSS);
  });
});

describe("DSG-19, DSG-20: a theme's values changed, and their effect seen first", () => {
  const CSS = `:root{--ink:#10241b;--sol:#fff}\n[data-theme="dark"]{--ink:#fff}\n.card{color:red}\n`;
  const themed = async () => {
    const made = await shop();
    const { boardId, projectId, link } = made;
    const sheet = `/api/v1/projects/${projectId}/variables`;
    await PUT(app, sheet, { css: CSS }, keyed(link));
    const tokens = async () => {
      const at = `/api/v1/boards/${boardId}/design-tokens`;
      return (await GET<{ data: DesignTokensDTO }>(app, at, withAuth())).json.data;
    };
    const change = (body: object) =>
      POST<{ data: TokensChangedDTO }>(
        app,
        `/api/v1/boards/${boardId}/design-tokens/changes`,
        body,
        withKey(),
      );
    const css = async () =>
      (await GET<{ data: { css: string } }>(app, sheet, keyed(link))).json.data.css;
    return { ...made, tokens, change, css };
  };

  it("writes a person's values once, draws again what reads the sheet, and gives it back byte for byte", async () => {
    const { tokens, change, css, link } = await themed();
    const { sha256 } = await tokens();
    const made = await change({
      sha256,
      theme: "dark",
      values: { "--ink": "#eee", "--sol": "#111" },
    });
    expect(made.status).toBe(200);
    expect(await css()).toBe(
      `:root{--ink:#10241b;--sol:#fff}\n[data-theme="dark"]{--ink:#eee;\n  --sol: #111}\n.card{color:red}\n`,
    );
    const now = await tokens();
    expect(now.sha256).toBe(made.json.data.sha256);
    expect(now.tokens.map((token) => token.themes.dark)).toEqual(["#eee", "#111"]);
    // Read before someone else's write: refused, theirs kept.
    const late = await change({ sha256, theme: "dark", values: { "--ink": "#000" } });
    expect(late.status).toBe(412);
    expectFail(late.json, "REVISION_CHANGED");
    const back = await undo(made.json.data.id, link);
    expectSuccess<DesignUndoneDTO>(back.json);
    expect(back.json.data).toEqual({ files: ["variables.css"], kept: [] });
    expect(await css()).toBe(CSS);
  });

  it("leaves a sheet written since as it is when the change is undone", async () => {
    const { tokens, change, css, link } = await themed();
    const made = await change({
      sha256: (await tokens()).sha256,
      theme: null,
      values: { "--ink": "#000" },
    });
    await change({ sha256: (await tokens()).sha256, theme: null, values: { "--sol": "#eee" } });
    const back = await undo(made.json.data.id, link);
    expectSuccess<DesignUndoneDTO>(back.json);
    expect(back.json.data).toEqual({ files: [], kept: ["variables.css"] });
    expect(await css()).toContain("--ink:#000;--sol:#eee");
  });

  it("changes a theme under whatever name the sheet gives it, and adds one under a plain name alone", async () => {
    const { tokens, change, css, projectId, link } = await themed();
    const named = CSS.replace('"dark"', '"Nuit_2"');
    await PUT(app, `/api/v1/projects/${projectId}/variables`, { css: named }, keyed(link));
    const { sha256, themes } = await tokens();
    expect(themes).toEqual(["Nuit_2"]);
    expectFail(
      (await change({ sha256, theme: "Jour_1", from: "Nuit_2" })).json,
      "VALIDATION_ERROR",
    );
    const made = await change({ sha256, theme: "Nuit_2", values: { "--ink": "#eee" } });
    expectSuccess<TokensChangedDTO>(made.json);
    expect(await css()).toBe(named.replace("{--ink:#fff}", "{--ink:#eee}"));
  });

  it("adds a theme from another, and refuses a name taken, a theme or a token there is not", async () => {
    const { tokens, change } = await themed();
    const { sha256 } = await tokens();
    for (const [body, code] of [
      [{ theme: "dark", from: null }, "CONFLICT"],
      [{ theme: "nuit", values: { "--ink": "#000" } }, "VALIDATION_ERROR"],
      [{ theme: null, values: { "--rien": "#000" } }, "VALIDATION_ERROR"],
      [{ theme: null, values: { "--ink": "red}body{display:none" } }, "VALIDATION_ERROR"],
      [{ theme: null, values: { "--ink": "url(https://x.test/a)" } }, "VALIDATION_ERROR"],
    ] as const)
      expectFail((await change({ sha256, ...body })).json, code);
    await change({ sha256, theme: "nuit", from: "dark" });
    const now = await tokens();
    expect(now.themes).toEqual(["dark", "nuit"]);
    expect(now.tokens[0]?.themes).toEqual({ dark: "#fff", nuit: "#fff" });
  });

  it("refuses a sheet, a screen or a part that holds a null character", async () => {
    const { boardId, link, projectId } = await themed();
    const at = `/api/v1/boards/${boardId}`;
    const nul = String.fromCharCode(0);
    for (const [path, body] of [
      [`/api/v1/projects/${projectId}/variables`, { css: `:root{--ink:'a${nul}b'}` }],
      [`${at}/screens/home.html`, { html: `<p>a${nul}b</p>` }],
      [`${at}/parts/nav.html`, { html: `<p>a${nul}b</p>` }],
    ] as const)
      expectFail((await PUT(app, path, body, keyed(link))).json, "VALIDATION_ERROR");
  });

  it("is refused to who may change the board and not its project", async () => {
    const { boardId, tokens, change, user, org } = await themed();
    const made = await change({
      sha256: (await tokens()).sha256,
      theme: null,
      values: { "--sol": "#eee" },
    });
    const { sha256 } = await tokens();
    const link = await insertTestAgentLink(user.id, org.id, { boards: [boardId] });
    // Nor is its undo, which is offered to who could alone.
    const at = `/api/v1/boards/${boardId}/design-survey`;
    const last = async (as: typeof link | null) =>
      (await GET<{ data: DesignSurveyDTO }>(app, at, as ? keyed(as) : withAuth())).json.data.last;
    expect(await last(link)).toBeNull();
    expect(await last(null)).toMatchObject({ id: made.json.data.id });
    expect((await undo(made.json.data.id, link)).status).toBeOneOf([403, 404]);
    const { status } = await POST(
      app,
      `/api/v1/boards/${boardId}/design-tokens/changes`,
      { sha256, theme: null, values: { "--ink": "#000" } },
      keyed(link),
    );
    expect(status).toBeOneOf([403, 404]);
    expect((await tokens()).sha256).toBe(sha256);
  });

  it("gives a screen whose values each answer to a name, the same while none is given", async () => {
    const { boardId } = await themed();
    const { json } = await GET<{ data: DesignPreviewDTO }>(
      app,
      `/api/v1/boards/${boardId}/design-preview?file=home.html`,
      withAuth(),
    );
    expectSuccess<DesignPreviewDTO>(json);
    const { document, shell, base, sheet } = json.data;
    expect(document).toContain("background:var(--cb-was-color-10241b, #10241b)");
    expect(document).toContain("font-size:var(--cb-was-size-14, 14px)");
    // The part's too, in its place; a colour seen through stays.
    expect(document).toContain("font-size:var(--cb-was-size-19, 19px)");
    expect(document).toContain("rgba(16,36,27,.2)");
    expect(sheet).toBe(false);
    expect(new URL(shell).origin).toBe(new URL(base).origin);
  });
});

describe("DSG-18: what changed since a delivery", () => {
  const pageOf = (words: string) =>
    `<link rel="stylesheet" href="variables.css"><h1 style="color:var(--ink)">${words}</h1><p>Fin</p>`;
  async function world() {
    const { user, org } = await signInMember("owner");
    startScreensStore();
    const made = await maquettesOf(org.id);
    const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
    const at = `/api/v1/boards/${made.boardId}`;
    const write = async (path: string, html: string) =>
      expect((await PUT(app, `${at}/${path}`, { html }, keyed(link))).status).toBe(200);
    const sheet = (css: string) =>
      PUT(app, `/api/v1/projects/${made.projectId}/variables`, { css }, keyed(link));
    const since = async () => {
      const { json } = await GET(app, `${at}/delivery`, withAuth());
      expectSuccess<DeliveryDTO>(json);
      return json.data;
    };
    const deliver = (body: object) => POST(app, `${at}/deliveries`, body, withKey());
    const delivered = async (body: object) => expect((await deliver(body)).status).toBe(201);
    await write("parts/nav.html", "<nav>Menu</nav>");
    await write("screens/a.html", pageOf("Un"));
    await write("screens/b.html", `<boardy-part src="parts/nav.html"></boardy-part><p>B</p>`);
    await sheet(":root{--ink:#10241b;--deep:var(--ink)}");
    return { ...made, org, link, at, write, sheet, since, deliver, delivered };
  }
  const statesOf = ({ screens: all }: DeliveryDTO) =>
    Object.fromEntries(all.map((one) => [one.path, one.state]));

  it("tells each screen by its file, its parts and its tokens, with the screens each touches", async () => {
    const { since, delivered, write, sheet } = await world();
    const first = await since();
    expect([first.last, statesOf(first)]).toEqual([null, { "a.html": "new", "b.html": "new" }]);
    await delivered({ state: first.state });
    const same = await since();
    expect(same.last?.by).toBeString();
    expect(statesOf(same)).toEqual({ "a.html": "same", "b.html": "same" });

    await sheet(`:root{--ink:#000;--deep:var(--ink)}[data-theme="dark"]{--ink:#fff}`);
    await write("parts/nav.html", "<nav>Menu 2</nav>");
    await write("screens/c.html", "<p>C</p>");
    const now = await since();
    const idOf = (path: string) => now.screens.find((one) => one.path === path)?.id ?? "";
    expect(statesOf(now)).toEqual({ "a.html": "changed", "b.html": "changed", "c.html": "new" });
    expect(now.tokens).toEqual([
      { name: "--ink", theme: null, before: "#10241b", after: "#000", screens: [idOf("a.html")] },
      { name: "--ink", theme: "dark", before: null, after: "#fff", screens: [idOf("a.html")] },
    ]);
    expect(now.components).toEqual([
      { path: "parts/nav.html", state: "changed", screens: [idOf("b.html")], moreScreens: 0 },
    ]);
  });

  it("delivers one screen alone, the others kept as they were delivered, and shows its code before and after", async () => {
    const { at, boardId, since, delivered, write } = await world();
    await delivered({ state: (await since()).state });
    await write("screens/a.html", pageOf("Deux"));
    await write("screens/b.html", "<p>B2</p>");
    const read = async (file: string) =>
      (await GET(app, `${at}/delivery-changes?file=${file}`, withAuth())).json;
    const json = await read("a.html");
    expectSuccess<DeliveryChangesDTO>(json);
    expect(json.data.changes.map(({ before, after }) => [before, after])).toEqual([
      [['      <h1 className="text-ink">Un</h1>'], ['      <h1 className="text-ink">Deux</h1>']],
    ]);
    const changed = await since();
    const a = changed.screens.find((one) => one.path === "a.html");
    // Another screen written since it was looked at stops nothing: this one's own state is named.
    await write("screens/b.html", "<p>B3</p>");
    await delivered({ screen: a?.id, state: a?.own });
    expect(statesOf(await since())).toEqual({ "a.html": "same", "b.html": "changed" });
    // One delivery alone lasts: the one it carried on leaves as an automatic version does.
    const kept = await db.select().from(boardVersions).where(eq(boardVersions.boardId, boardId));
    const lasting = kept.filter((row) => row.kind === "delivered" && !row.expiresAt);
    expect(lasting.length).toBe(1);
    // Each delivery keeps the parts its own screens showed, however many the board holds.
    expect(
      lasting[0]?.snapshot.baseline?.deliveries.map((one) => one.parts.map(({ path }) => path)),
    ).toEqual([[], ["parts/nav.html"]]);
    expectFail(await read("c.html"), "SCREEN_NOT_FOUND");
  });

  it("tells a part by the last delivery of any screen that showed it", async () => {
    const { since, delivered, write } = await world();
    const deliver = async (path: string) => {
      const one = (await since()).screens.find((screen) => screen.path === path);
      await delivered({ screen: one?.id, state: one?.own });
    };
    await deliver("a.html");
    await deliver("b.html");
    // A screen delivered without a part another was delivered with takes it: nothing of it is new.
    await write("screens/a.html", `<boardy-part src="parts/nav.html"></boardy-part>`);
    const taken = await since();
    expect([statesOf(taken), taken.components]).toEqual([
      { "a.html": "changed", "b.html": "same" },
      [],
    ]);
    await write("parts/nav.html", "<nav>Menu 2</nav>");
    expect((await since()).components).toMatchObject([
      { path: "parts/nav.html", state: "changed", screens: taken.screens.map(({ id }) => id) },
    ]);
    await write("parts/pied.html", "<footer>Pied</footer>");
    await write("screens/b.html", `<boardy-part src="parts/pied.html"></boardy-part>`);
    expect((await since()).components).toContainEqual(
      expect.objectContaining({ path: "parts/pied.html", state: "new" }),
    );
  });

  it("tells nothing of a board restored then delivered, once its parts are read again", async () => {
    const { at, since, delivered, write } = await world();
    await write("parts/bouton.html", "<b>Envoyer</b>");
    await write("parts/carte.html", "<div><cb-bouton></cb-bouton></div>");
    await write("screens/a.html", "<cb-carte></cb-carte>");
    const { json } = await POST<{ data: { id: string } }>(
      app,
      `${at}/versions`,
      { name: "Avant" },
      withKey(),
    );
    await write("parts/carte.html", "<div>x<cb-bouton></cb-bouton></div>");
    const back = await POST(app, `/api/v1/versions/${json.data.id}/restore`, undefined, withKey());
    expect(back.status).toBe(200);
    await delivered({ state: (await since()).state });
    // What the daily cleanup does: no file is written, a part brought back is read.
    await fillLoads();
    const now = await since();
    expect([statesOf(now), now.components]).toEqual([{ "a.html": "same", "b.html": "same" }, []]);
  });

  it("is refused once a file was written since it was looked at, and to who may only look", async () => {
    const { org, since, deliver, write } = await world();
    const { state } = await since();
    await write("screens/a.html", pageOf("Deux"));
    const { status, json } = await deliver({ state });
    expect(status).toBe(412);
    expectFail(json, "REVISION_CHANGED");
    expect((await since()).last).toBeNull();
    const now = (await since()).state;
    for (const [body, code] of [
      [{ state: now, section: crypto.randomUUID() }, "SECTION_NOT_FOUND"],
      [{ state: now, screen: crypto.randomUUID() }, "SCREEN_NOT_FOUND"],
      [{ state: "x" }, "VALIDATION_ERROR"],
    ] as const)
      expectFail((await deliver(body)).json, code);
    await signInBeside(org.id, "viewer");
    expect((await since()).state).toBe(now);
    const looked = await deliver({ state: now });
    expect(looked.status).toBe(403);
    expectFail(looked.json, "FORBIDDEN");
    expect((await since()).last).toBeNull();
  });
});

describe("DSG-12: a component changed in one place or everywhere", () => {
  const BOUTON = `<script type="application/json" data-cb-component>{"settings":{"ton":{"values":["vif","doux"],"default":"vif"}},"states":["hover"]}</script><button><slot>Bouton</slot></button>`;
  const PAGE = `<p>Té 👋</p><cb-bouton  class='x'>Aller &amp; retour</cb-bouton><cb-bouton ton="vif"><b>Oui</b></cb-bouton>`;
  async function world() {
    const made = await shop();
    const write = (at: string, html: string) =>
      PUT(app, `/api/v1/boards/${made.boardId}/${at}`, { html }, keyed(made.link));
    await write("parts/bouton.html", BOUTON);
    await write("parts/pied.html", "<footer><cb-bouton>Pied</cb-bouton></footer>");
    await write("screens/a.html", PAGE);
    const at = `/api/v1/boards/${made.boardId}/components/bouton`;
    const detail = async () => {
      const { json } = await GET(app, at, withAuth());
      expectSuccess<ComponentDetailDTO>(json);
      return json.data;
    };
    const send = (body: object) => POST(app, `${at}/changes`, body, keyed(made.link));
    const sent = async (body: object) => {
      const { json } = await send(body);
      expectSuccess<ComponentChangedDTO>(json);
      return json.data;
    };
    return { ...made, write, detail, send, sent };
  }

  it("tells each place it stands, and sets one alone, given back byte for byte", async () => {
    const { boardId, link, detail, sent } = await world();
    const { html, uses } = await detail();
    expect(html).toBe(BOUTON);
    expect(
      uses.map(({ path, at, settings, words, title }) => ({ path, at, settings, words, title })),
    ).toEqual([
      { path: "a.html", at: 1, settings: {}, words: "Aller & retour", title: expect.any(String) },
      { path: "a.html", at: 2, settings: { ton: "vif" }, words: null, title: expect.any(String) },
      { path: "parts/pied.html", at: 1, settings: {}, words: "Pied", title: null },
    ]);
    const [use] = uses;
    const made = await sent({
      where: "here",
      path: use?.path,
      sha256: use?.sha256,
      at: use?.at,
      settings: { ton: "doux" },
      state: "hover",
      words: "<Partir>",
    });
    expect(made.files).toEqual(["a.html"]);
    const now = await fileAt(boardId, "a.html", link);
    expect(now).toBe(
      PAGE.replace(
        "<cb-bouton  class='x'>Aller &amp; retour",
        `<cb-bouton ton="doux" state="hover"  class='x'>&lt;Partir&gt;`,
      ),
    );
    expect(await fileAt(boardId, "parts/bouton.html", link)).toBe(BOUTON);
    expect((await detail()).uses[0]).toMatchObject({
      sha256: made.sha256,
      settings: { ton: "doux" },
      state: "hover",
      words: "<Partir>",
    });
    const cleared = await sent({
      where: "here",
      path: "a.html",
      sha256: made.sha256,
      at: 1,
      settings: { ton: null },
      state: null,
    });
    expect(await fileAt(boardId, "a.html", link)).toContain("<cb-bouton  class='x'>&lt;Partir");
    expect((await undo(cleared.id, link)).status).toBe(200);
    expect((await undo(made.id, link)).status).toBe(200);
    expect(await fileAt(boardId, "a.html", link)).toBe(PAGE);
  });

  it("changes the original: every screen showing it is drawn again, its own settings kept", async () => {
    const { boardId, link, detail, sent } = await world();
    const revision = async () =>
      (await db.select().from(screens).where(eq(screens.path, "a.html")))[0]?.contentRevision ?? 0;
    const before = await revision();
    const { sha256 } = await detail();
    const soft = await sent({ where: "everywhere", sha256, settings: { ton: "doux" } });
    expect(soft.files).toEqual(["parts/bouton.html"]);
    expect(await revision()).toBe(before + 1);
    expect(await fileAt(boardId, "a.html", link)).toBe(PAGE);
    const { json } = await GET(app, `/api/v1/boards/${boardId}/components`, withAuth());
    expectSuccess<ComponentsDTO>(json);
    expect(json.data.components[0]?.settings[0]?.default).toBe("doux");

    const written = (await detail()).html.replace("<slot>Bouton", "👋<slot>Bouton 👌");
    const made = await sent({ where: "original", sha256: soft.sha256, html: written });
    expect(await fileAt(boardId, "parts/bouton.html", link)).toBe(written);
    expect(await revision()).toBe(before + 2);
    expect((await undo(made.id, link)).status).toBe(200);
    expect((await undo(soft.id, link)).status).toBe(200);
    expect(await fileAt(boardId, "parts/bouton.html", link)).toBe(BOUTON);
  });

  it("asked again once taken back, leaves the file as it did, in one use as everywhere", async () => {
    const { link, detail, sent } = await world();
    const { sha256, uses } = await detail();
    const settings = { ton: "doux" };
    for (const body of [
      { where: "everywhere", sha256, settings },
      { where: "here", path: "a.html", sha256: uses[0]?.sha256, at: 1, settings },
    ]) {
      const made = await sent(body);
      const [path = ""] = made.files;
      expect(made.files).toHaveLength(1);
      const { json } = await undo(made.id, link);
      expectSuccess<DesignUndoneDTO>(json);
      expect(json.data).toEqual({ files: [path], kept: [] });
      const read = await detail();
      expect([read.sha256, read.uses[0]?.sha256]).toEqual([sha256, uses[0]?.sha256]);
      const again = await sent(body);
      expect(again).toEqual({ id: expect.any(String), files: [path], sha256: made.sha256 });
      expect(again.id).not.toBe(made.id);
      await undo(again.id, link);
    }
  });

  it("DSG-16: says where the repository holds it, its look untouched, and the code imports it", async () => {
    const { boardId, link, write, detail, send, sent } = await world();
    await write("screens/nav.html", `<boardy-part src="parts/nav.html"></boardy-part>`);
    const code = { file: "src/components/ui/button.tsx", name: "Button" };
    const said = await sent({ where: "code", sha256: (await detail()).sha256, code });
    expect((await detail()).html).toEndWith("<button><slot>Bouton</slot></button>");
    const read = async (query: string) => {
      const { json } = await GET(app, `/api/v1/boards/${boardId}/${query}`, withAuth());
      expectSuccess<DesignCodeDTO>(json);
      return json.data;
    };
    const { react, components } = await read("design-code?file=a.html&at=1");
    expect(react).toBe(
      'import { Button } from "@/components/ui/button";\n\n<Button>Aller &amp; retour</Button>\n',
    );
    expect(components).toEqual([{ path: "parts/bouton.html", name: "Button", code }]);
    const moved = { ...code, from: "@acme/ui" };
    const again = await sent({ where: "code", sha256: said.sha256, code: moved });
    expect((await read("design-code?file=a.html")).react).toStartWith(
      'import { Button } from "@acme/ui";',
    );
    expect((await sent({ where: "code", sha256: again.sha256, code: moved })).id).toBeNull();
    for (const bad of [
      { ...code, file: "../../etc/passwd.ts" },
      { ...code, name: "Button } from 'x'; alert(1) //" },
      { ...code, from: 'x";alert(1)//' },
    ])
      expectFail(
        (await send({ where: "code", sha256: again.sha256, code: bad })).json,
        "VALIDATION_ERROR",
      );
    await undo(again.id, link);
    await undo(said.id, link);
    expect(await fileAt(boardId, "parts/bouton.html", link)).toBe(BOUTON);
  });

  it("reaches the screens that show it by a part a version gave back, whose uses are not read yet", async () => {
    const { write, detail, sent } = await world();
    await write("screens/b.html", "<p><cb-pied></cb-pied></p>");
    await db
      .update(screenParts)
      .set({ loads: null })
      .where(eq(screenParts.path, "parts/pied.html"));
    const revision = async () =>
      (await db.select().from(screens).where(eq(screens.path, "b.html")))[0]?.contentRevision ?? 0;
    const before = await revision();
    const { sha256 } = await detail();
    await sent({ where: "everywhere", sha256, settings: { ton: "doux" } });
    expect(await revision()).toBe(before + 1);
  });

  it("writes over nobody, and takes only what the component declares", async () => {
    const { boardId, link, write, detail, send, sent } = await world();
    const { sha256, uses } = await detail();
    const here = { where: "here", path: "a.html", sha256: uses[0]?.sha256, at: 1 };
    for (const body of [
      { ...here, settings: { ton: "criard" } },
      { ...here, settings: { taille: "vif" } },
      { ...here, state: "disabled" },
      { ...here, at: 0, settings: { ton: "doux" } },
      { ...here, at: 2, words: "Non" },
      { where: "everywhere", sha256, settings: { ton: "criard" } },
      { where: "everywhere", sha256, settings: { constructor: "vif" } },
    ])
      expectFail((await send(body)).json, "VALIDATION_ERROR");
    expect((await sent({ where: "original", sha256, html: BOUTON })).id).toBeNull();
    await write("screens/a.html", `${PAGE}<hr>`);
    await write("parts/bouton.html", `${BOUTON} `);
    for (const body of [
      { ...here, settings: { ton: "doux" } },
      { where: "everywhere", sha256, settings: { ton: "doux" } },
      { where: "original", sha256, html: "<b></b>" },
    ]) {
      const { status, json } = await send(body);
      expect(status).toBe(412);
      expectFail(json, "REVISION_CHANGED");
    }
    expect(await fileAt(boardId, "a.html", link)).toBe(`${PAGE}<hr>`);
    expect(await db.$count(designChanges)).toBe(0);
    const gone = await POST(
      app,
      `/api/v1/boards/${boardId}/components/rien/changes`,
      { where: "original", sha256, html: "<b></b>" },
      keyed(link),
    );
    expectFail(gone.json, "PART_NOT_FOUND");
  });
});

describeIsolation(designIsolation);
