import { beforeEach, describe, expect, it } from "bun:test";
import type { ProposalDetailDTO, ProposalDTO } from "@app/types/modules/proposals/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { asc, eq } from "drizzle-orm";
import {
  archiveEntries,
  auditLog,
  boards,
  organization,
  proposalScreens,
  proposals,
  screens,
} from "../../../src/db/schema";
import { grantAccess } from "../../../src/db/tenant";
import { boundsOf } from "../../../src/modules/screens/queries";
import { sweepCandidates } from "../../../src/modules/storage/queries";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, signInBeside } from "../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../helpers/db";
import { insertTestAgentLink, insertTestZone } from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { sendsJobs } from "../../helpers/jobs";
import {
  DELETE,
  GET,
  keyed,
  POST,
  PUT,
  withAgent,
  withAuth,
  withKey,
  withRevision,
} from "../../helpers/request";
import { DARK, pageAt, proposed, signedInHome, writeScreen } from "../../helpers/screen-proposals";
import { fillScreens, maquettesOf, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { proposalsIsolation } from "./proposals.isolation";

const app = createTestApp();

// A screen written enqueues its drawing in its transaction.
sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

const home = () => signedInHome(app);

const listed = async (boardId: string, query = "") => {
  const { status, json } = await GET(
    app,
    `/api/v1/boards/${boardId}/proposals${query}`,
    withAuth(),
  );
  expect(status).toBe(200);
  expectSuccess<ProposalDTO[]>(json);
  return json.data;
};
const detail = async (id: string) => {
  const { status, json } = await GET(app, `/api/v1/proposals/${id}`, withAuth());
  expect(status).toBe(200);
  expectSuccess<ProposalDetailDTO>(json);
  return json.data;
};
const refusal = async (boardId: string, body: object) =>
  POST(app, `/api/v1/boards/${boardId}/proposals`, body, withAuth());

describe("PRP-01, PRP-02: a proposal behind a screen", () => {
  it("is kept as what it changes, signed, under the first free letter, its screen's look untouched", async () => {
    const { boardId, link, user } = await home();
    const made = await proposed(app, link, boardId);
    expect(made).toMatchObject({
      letter: "A",
      name: "Le coup de feu",
      note: "Sombre, les plats d'abord",
      state: "open",
      sectionId: null,
      revision: 1,
      layers: { mood: true, layout: true, content: true },
      author: { id: user.id, agent: "Claude Code · MacBook" },
    });
    expect(made.screens).toMatchObject([
      { path: "home.html", title: "home", whole: false, changed: false, lost: [] },
    ]);
    const entries = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "proposal.created"))
      .orderBy(asc(auditLog.createdAt));
    expect(entries[0]?.metadata).toEqual({ name: "A, Le coup de feu" });
    expect((await proposed(app, link, boardId)).letter).toBe("B");
    const { difference } = await detail(made.id);
    expect(difference.mood).toEqual({ "--paper": "#101010" });
    expect(difference.layout[0]?.html).toBe(
      `<header data-cb-id="${difference.layout[0]?.id}"><p>Ce soir</p></header>`,
    );
    const [row] = await db.select().from(screens).where(eq(screens.path, "home.html"));
    expect(row?.fileIds?.ids).toHaveLength(2);
  });

  it("PRP-06: shows itself at an address of its own, on the screens' origin", async () => {
    const { boardId, link } = await home();
    const made = await proposed(app, link, boardId);
    const page = await pageAt(made.screens[0]?.url);
    expect(page).toContain("Bonsoir</h1>");
    expect(page).toContain("<p>Ce soir</p></header>");
    expect(page).toContain("<style data-cb-mood>:root{--paper:#101010;}</style>");
    expect(page).not.toContain("Essayer");
    const url = made.screens[0]?.url ?? "";
    expect(await pageAt(url.replace(made.id, crypto.randomUUID()))).toBeNull();
    expect(await pageAt(url.replace("home.html", "cart.html"))).toBeNull();
    expect(await pageAt(url.replace(made.id, "x"))).toBeNull();
  });

  it("brings a whole file where little is kept, which stands whatever its screen becomes", async () => {
    const { boardId, link } = await home();
    const made = await proposed(app, link, boardId, {
      screen: "home.html",
      name: "Refait",
      layout: [{ file: screenHtml("Refait") }],
      content: [{ element: "h1", text: "Bonsoir" }],
    });
    expect(made.layers).toEqual({ mood: false, layout: true, content: true });
    await writeScreen(app, link, boardId, "home.html", "<h1>Tout autre</h1>");
    const [now] = await listed(boardId);
    expect(now?.screens[0]).toMatchObject({ whole: true, changed: true, lost: [] });
    expect(await pageAt(now?.screens[0]?.url)).toContain("Bonsoir</h1>");
  });

  it("PRP-04: follows its screen as it changes, and says what it lost, on its own base then", async () => {
    const { boardId, link } = await home();
    await proposed(app, link, boardId);
    const [before] = await db.select().from(screens).where(eq(screens.path, "home.html"));
    const file = await pageAt((await listed(boardId))[0]?.screens[0]?.url.split("?")[0]);
    expect(file).toContain("data-cb-id");
    await writeScreen(
      app,
      link,
      boardId,
      "home.html",
      screenHtml(
        "Accueil",
        `<section class="hero"><p>Un mot</p><a href="#">Essayer</a></section><footer>Neuf</footer>`,
      ),
    );
    const [followed] = await listed(boardId);
    expect(followed?.screens[0]).toMatchObject({ changed: true, lost: [] });
    expect(await pageAt(followed?.screens[0]?.url)).toContain("<footer>Neuf</footer>");

    await writeScreen(app, link, boardId, "home.html", screenHtml("Accueil", "<p>Vide</p>"));
    const [lost] = await listed(boardId);
    expect(lost?.screens[0]?.lost).toEqual([{ kind: "section", words: "Un mot" }]);
    const page = await pageAt(lost?.screens[0]?.url);
    expect(page).toContain("<p>Ce soir</p></header>");
    expect(page).not.toContain("Vide");
    const [base] = await db.select().from(proposalScreens);
    expect(base?.baseSha256).toBe(before?.fileSha256 ?? "");
    // Nobody is to decide of it any more: its screen's file is not read for it at each read.
    await db.update(proposals).set({ state: "discarded", decidedAt: new Date() });
    expect((await listed(boardId))[0]?.screens[0]).toMatchObject({ changed: true, lost: [] });
  });

  it("refuses what it could not show, and keeps nothing of it", async () => {
    const { boardId } = await home();
    const on = { screen: "home.html", name: "Non" };
    const cases = [
      on,
      { ...on, layout: [{ element: ".nope", html: "" }] },
      { ...on, layout: [{ element: "h1, p", html: "" }] },
      { ...on, layout: [{ element: "h1 >", html: "" }] },
      { ...on, layout: [{ element: "body", html: "" }] },
      { ...on, layout: [{ element: ".hero", html: "<div><p>x</p>" }] },
      { ...on, layout: [{ element: ".hero p", html: "</section><i>x</i>" }] },
      { ...on, layout: [{ element: "h1", html: "" }, { file: "<p>x" }] },
      {
        ...on,
        layout: [{ element: ".hero", html: "" }],
        content: [{ element: ".hero p", text: "x" }],
      },
      { ...on, content: [{ element: ".hero", text: "x" }] },
      { ...on, content: [{ element: "h1", src: "x.png" }] },
      {
        ...on,
        content: [
          { element: "h1", text: "x" },
          { element: "body > h1", text: "y" },
        ],
      },
      { ...on, mood: { paper: "#fff" } },
      { ...on, mood: { "--paper": "red}</style><script>" } },
      { name: "Non", mood: { "--paper": "#fff" } },
    ];
    for (const body of cases) {
      const { status, json } = await refusal(boardId, body);
      expect({ body, status }).toEqual({ body, status: 400 });
      expectFail(json, "VALIDATION_ERROR");
    }
    for (const [body, code] of [
      [{ screen: "none.html", name: "Non", mood: { "--a": "1" } }, "SCREEN_NOT_FOUND"],
      [{ section: crypto.randomUUID(), name: "Non", mood: { "--a": "1" } }, "SECTION_NOT_FOUND"],
    ] as const) {
      const { status, json } = await refusal(boardId, body);
      expect(status).toBe(404);
      expectFail(json, code);
    }
    expect(await db.$count(proposals)).toBe(0);
  });

  it("refuses 412 when the screen was written since `base`, its ids alone apart", async () => {
    const { boardId, link } = await home();
    const [row] = await db.select().from(screens).where(eq(screens.path, "home.html"));
    const body = { screen: "home.html", ...DARK, base: { "home.html": row?.fileSha256 ?? "" } };
    await proposed(app, link, boardId, body);
    await proposed(app, link, boardId, body);
    await writeScreen(app, link, boardId, "home.html", screenHtml("Autre", "<p class=hero>x</p>"));
    const { status, json } = await refusal(boardId, body);
    expect(status).toBe(412);
    expectFail(json, "REVISION_CHANGED");
  });

  it("stops at 26, and gives a deleted one's letter again", async () => {
    const { boardId, link, org } = await home();
    const first = await proposed(app, link, boardId);
    const [row] = await db.select().from(proposals);
    if (!row) throw new Error("no proposal");
    await db.insert(proposals).values(
      [..."BCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter) => ({
        ...row,
        id: crypto.randomUUID(),
        organizationId: org.id,
        letter,
      })),
    );
    const { status, json } = await refusal(boardId, { screen: "home.html", ...DARK });
    expect(status).toBe(409);
    expectFail(json, "CONFLICT");
    expect((await DELETE(app, `/api/v1/proposals/${first.id}`, withRevision(1))).status).toBe(204);
    expect((await proposed(app, link, boardId)).letter).toBe("A");
  });
});

describe("PRP-03: a proposal behind a section", () => {
  it("changes several of its screens, each with a page of its own", async () => {
    const { boardId, org, pageId, link } = await home();
    const section = await insertTestZone(org.id, pageId, { name: "Achat", w: 900, h: 900 });
    await db.update(screens).set({ parentNodeId: section });
    const body = { section: section, name: "Vert", mood: { "--paper": "#0a0" } };
    const unnamed = await refusal(boardId, { ...body, content: [{ element: "h1", text: "x" }] });
    expect(unnamed.status).toBe(400);
    const made = await proposed(app, link, boardId, {
      ...body,
      content: [{ screen: "cart.html", element: "h1", text: "Mon panier" }],
    });
    expect(made).toMatchObject({ letter: "A", screenId: null, sectionId: section });
    expect(made.screens.map((screen) => screen.path)).toEqual(["cart.html", "home.html"]);
    expect(await pageAt(made.screens[0]?.url)).toContain("Mon panier</h1>");
    expect(await pageAt(made.screens[1]?.url)).toContain("Accueil</h1>");
    // A screen's own letters are its own.
    expect((await proposed(app, link, boardId)).letter).toBe("A");

    // Kept on both, it is not written again on one alone: the other could not be given back.
    const path = `/api/v1/proposals/${made.id}`;
    await PUT(app, `${path}/decision`, { state: "kept" }, withRevision(1));
    const alone = { name: "Vert", content: [{ screen: "cart.html", element: "h1", text: "x" }] };
    const { status, json } = await PUT(app, path, alone, withRevision(2));
    expect(status).toBe(409);
    expectFail(json);
    expect(json.detail).toContain("home.html");

    // PRP-05: a section's proposal goes with the last of its screens to leave the archives.
    const purged = async (screenPath: string) => {
      const [row] = await db.select().from(screens).where(eq(screens.path, screenPath));
      await DELETE(app, `/api/v1/screens/${row?.id}`, withAuth());
      const [entry] = await db.select().from(archiveEntries);
      const gone = await DELETE(app, `/api/v1/archives/${entry?.id}`, withAuth());
      expect(gone.status).toBe(204);
    };
    await purged("cart.html");
    expect(await db.$count(proposals)).toBe(2);
    await purged("home.html");
    expect(await db.$count(proposals)).toBe(0);
  });
});

describe("PRP-08, PRP-09: written again, and deleted", () => {
  it("is replaced whole against its screen as it is, under its letter, by the revision read", async () => {
    const { boardId, link } = await home();
    const { id } = await proposed(app, link, boardId);
    await db.update(proposals).set({ state: "discarded", decidedAt: new Date() });
    const path = `/api/v1/proposals/${id}`;
    const body = { name: "Plus doux", mood: { "--paper": "#222" } };
    expect((await PUT(app, path, body, withAuth())).status).toBe(428);
    expect((await PUT(app, path, body, withRevision(9))).status).toBe(412);
    const { status, json } = await PUT(app, path, body, withRevision(1));
    expect(status).toBe(200);
    expectSuccess<ProposalDTO>(json);
    expect(json.data).toMatchObject({
      letter: "A",
      name: "Plus doux",
      note: "",
      state: "open",
      revision: 2,
      layers: { mood: true, layout: false, content: false },
      author: { agent: null },
    });
    expect(await db.$count(proposalScreens)).toBe(1);
  });

  it("is deleted by a person alone", async () => {
    const { boardId, link } = await home();
    const { id } = await proposed(app, link, boardId);
    const path = `/api/v1/proposals/${id}`;
    const asked = await DELETE(
      app,
      path,
      withAgent(link.secret, { headers: { "if-match": '"1"' } }),
    );
    expect(asked.status).toBe(401);
    expect((await DELETE(app, path, withRevision(9))).status).toBe(412);
    expect((await DELETE(app, path, withRevision(1))).status).toBe(204);
    expect(await listed(boardId)).toEqual([]);
    expect((await GET(app, path, withAuth())).status).toBe(404);
  });

  it("is written by a link that may write screens alone", async () => {
    const { boardId, org, projectId, user } = await home();
    const reader = await insertTestAgentLink(user.id, org.id, {
      projects: [projectId],
      capabilities: ["comment"],
    });
    const { status } = await POST(
      app,
      `/api/v1/boards/${boardId}/proposals`,
      { screen: "home.html", ...DARK },
      keyed(reader),
    );
    expect(status).toBe(403);
  });
});

describe("who writes proposals", () => {
  it.each(["viewer", "commenter"] as const)("a %s reads them, and writes none", async (role) => {
    const { boardId, org, link } = await home();
    const a = await proposed(app, link, boardId);
    const before = await db.select().from(proposals);
    await signInBeside(org.id, role);
    expect((await listed(boardId)).map((one) => one.id)).toEqual([a.id]);
    const board = `/api/v1/boards/${boardId}`;
    const proposal = `/api/v1/proposals/${a.id}`;
    const mix = { name: "M", screen: a.screenId, mood: a.id, revisions: { [a.id]: 1 } };
    for (const [door, { status, json }] of [
      [
        "propose",
        await POST(app, `${board}/proposals`, { screen: "home.html", ...DARK }, withKey()),
      ],
      ["mix", await POST(app, `${board}/mixes`, mix, withKey())],
      ["change", await PUT(app, proposal, DARK, withRevision(1))],
      ["keep", await PUT(app, `${proposal}/decision`, { state: "kept" }, withRevision(1))],
      [
        "set aside",
        await PUT(app, `${proposal}/decision`, { state: "discarded" }, withRevision(1)),
      ],
      ["delete", await DELETE(app, proposal, withRevision(1))],
    ] as const) {
      expect([door, status]).toEqual([door, 403]);
      expectFail(json, "FORBIDDEN");
    }
    expect(await db.select().from(proposals)).toEqual(before);
  });
});

describe("PRP-05: what proposals hold", () => {
  it("counts in the organization's room, is refused past it before the store is written, and frees it", async () => {
    const { boardId, link, org, pageId } = await home();
    const grant = grantAccess(org.id, "job-payload");
    const before = (await boundsOf(grant)).bytes;
    const made = await proposed(app, link, boardId);
    const [row] = await db.select().from(screens).where(eq(screens.path, "home.html"));
    const [kept] = await db.select().from(proposals);
    const withIds = (await boundsOf(grant)).bytes;
    expect(withIds).toBeGreaterThan(before + (row?.sizeBytes ?? 0));
    // A second on the same base adds what it changes alone.
    await proposed(app, link, boardId);
    expect((await boundsOf(grant)).bytes).toBe(withIds + (kept?.sizeBytes ?? 0));
    await DELETE(app, `/api/v1/proposals/${made.id}`, withRevision(1));
    expect((await boundsOf(grant)).bytes).toBe(withIds);

    await fillScreens(org.id, boardId, pageId, 1, SCREEN_LIMITS.boundBytes);
    const { status, json } = await refusal(boardId, { screen: "home.html", ...DARK });
    expect(status).toBe(403);
    expectFail(json, "ORGANIZATION_BOUNDS_REACHED");
  });

  it("keeps its base and its files from the store's sweep while it stands on them", async () => {
    const { boardId, link } = await home();
    const made = await proposed(app, link, boardId, {
      screen: "home.html",
      name: "Refait",
      layout: [{ file: screenHtml("Refait") }],
    });
    await writeScreen(app, link, boardId, "home.html", "<h1>Tout autre</h1>");
    const [held] = await db.select().from(proposalScreens);
    const keys = [held?.baseKey, held?.fileKey];
    const swept = async () => (await sweepCandidates(0, 5, null, 100)).map((object) => object.key);
    expect((await swept()).filter((key) => keys.includes(key))).toEqual([]);
    await DELETE(app, `/api/v1/proposals/${made.id}`, withRevision(1));
    expect((await swept()).filter((key) => keys.includes(key))).toHaveLength(2);
  });

  it("waits with its screen in the archives, and goes with its board and its organization", async () => {
    const { boardId, link, org, user } = await home();
    await proposed(app, link, boardId);
    await db.update(screens).set({ archivedAt: new Date() });
    expect(await listed(boardId)).toEqual([]);
    await db.update(screens).set({ archivedAt: null });
    expect(await listed(boardId)).toHaveLength(1);
    await db.delete(boards).where(eq(boards.id, boardId));
    expect(await db.$count(proposals)).toBe(0);

    const world = await maquettesOf(org.id);
    const again = await insertTestAgentLink(user.id, org.id, { projects: [world.projectId] });
    await writeScreen(app, again, world.boardId, "home.html", screenHtml("Accueil"));
    await proposed(app, again, world.boardId, {
      screen: "home.html",
      name: "A",
      mood: { "--a": "1" },
    });
    await db.delete(organization).where(eq(organization.id, org.id));
    expect([await db.$count(proposals), await db.$count(proposalScreens)]).toEqual([0, 0]);
  });
});

describe("PRP-01: a board's proposals", () => {
  it("filters by state, and refuses another", async () => {
    const { boardId, link } = await home();
    const made = await proposed(app, link, boardId);
    await proposed(app, link, boardId);
    await db
      .update(proposals)
      .set({ state: "discarded", decidedAt: new Date() })
      .where(eq(proposals.id, made.id));
    expect((await listed(boardId, "?state=open")).map((one) => one.letter)).toEqual(["B"]);
    expect((await listed(boardId, "?state=discarded")).map((one) => one.letter)).toEqual(["A"]);
    const { status, json } = await GET(
      app,
      `/api/v1/boards/${boardId}/proposals?state=lost`,
      withAuth(),
    );
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
  });

  it("takes as many statements for one as for five", async () => {
    const { boardId, link } = await home();
    await proposed(app, link, boardId);
    await listed(boardId);
    const one = await countStatements(() => listed(boardId));
    for (let more = 0; more < 4; more++) await proposed(app, link, boardId);
    expect(await countStatements(() => listed(boardId))).toEqual(one);
  });
});

describeIsolation(proposalsIsolation);
