import { beforeEach, describe, expect, it } from "bun:test";
import type { ProposalDTO, ProposalMixDTO } from "@app/types/modules/proposals/dto";
import { proposals } from "../../../src/db/schema";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { sendsJobs } from "../../helpers/jobs";
import { GET, POST, PUT, withAuth, withKey, withRevision } from "../../helpers/request";
import { DARK, pageAt, proposed, signedInHome } from "../../helpers/screen-proposals";
import { maquettesOf, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** PRP-18: proposals of one place mixed, shown first, then written as one more. */

const app = createTestApp();

sendsJobs();
beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

async function three() {
  const { user, org, link, ...world } = await signedInHome(app);
  const on = (body: object) => proposed(app, link, world.boardId, { screen: "home.html", ...body });
  const mood = await on({ name: "Bleu", mood: { "--paper": "#0000ff" } });
  const layout = await on({ name: "Large", layout: DARK.layout });
  const words = await on({
    name: "Mots",
    content: [...DARK.content, { element: ".hero p", text: "Deux mots" }],
  });
  return { ...world, org, link, mood, layout, words, screenId: mood.screenId ?? "" };
}

const read = async (boardId: string, query: Record<string, string>) =>
  GET(app, `/api/v1/boards/${boardId}/mix?${new URLSearchParams(query)}`, withAuth());
const mixed = async (boardId: string, query: Record<string, string>) => {
  const { status, json } = await read(boardId, query);
  expect(status).toBe(200);
  expectSuccess<ProposalMixDTO>(json);
  return json.data;
};
const write = (boardId: string, body: object) =>
  POST(app, `/api/v1/boards/${boardId}/mixes`, body, withKey());
const made = async (boardId: string, body: object) => {
  const { status, json } = await write(boardId, body);
  expect(status).toBe(201);
  expectSuccess<ProposalDTO>(json);
  return json.data;
};
const decide = (id: string, revision: number, state: string) =>
  PUT(app, `/api/v1/proposals/${id}/decision`, { state }, withRevision(revision));

describe("PRP-18: a mix", () => {
  it("shows each layer from its own, names the words with no place, then is one proposal more", async () => {
    const { boardId, screenId, mood, layout, words } = await three();
    const recipe = { mood: mood.id, layout: layout.id, content: words.id };
    const shown = await mixed(boardId, { screen: screenId, ...recipe });
    const page = await pageAt(shown.screens[0]?.url);
    for (const part of ["--paper:#0000ff", "Ce soir", "Bonsoir</h1>"]) expect(page).toContain(part);
    expect(page).not.toContain("Deux mots");
    expect(shown.screens[0]?.lost.map((one) => one.words)).toEqual(["Un mot"]);
    expect(await db.$count(proposals)).toBe(3);

    const revisions = { [mood.id]: 1, [layout.id]: 1, [words.id]: 1 };
    const one = await made(boardId, { screen: screenId, ...recipe, revisions, name: "A × B × C" });
    expect(one).toMatchObject({
      letter: "D",
      state: "open",
      author: { agent: null },
      mixedFrom: [
        { letter: "A", name: "Bleu", layers: ["mood"] },
        { letter: "B", name: "Large", layers: ["layout"] },
        { letter: "C", name: "Mots", layers: ["content"] },
      ],
    });
    const written = await pageAt(one.screens[0]?.url);
    expect(written?.replaceAll(/[0-9a-f]{64}/g, "")).toBe(page?.replaceAll(/[0-9a-f]{64}/g, ""));
    expect((await decide(one.id, 1, "kept")).status).toBe(200);
  });

  it("takes one block alone, of those it says may be taken", async () => {
    const { boardId, screenId, layout } = await three();
    const { screens, blocks } = await mixed(boardId, { screen: screenId });
    expect([screens.length, blocks.length]).toEqual([0, 1]);
    const [block] = blocks;
    expect(block?.proposalId).toBe(layout.id);
    const named = `${block?.proposalId}.${block?.screenId}.${block?.id}`;
    const one = await made(boardId, {
      screen: screenId,
      block: named,
      revisions: { [layout.id]: 1 },
      name: "Son entête",
    });
    expect(one.mixedFrom).toEqual([{ letter: "B", name: "Large", layers: ["block"] }]);
    expect(await pageAt(one.screens[0]?.url)).toContain("Ce soir");
  });

  it("goes over a whole file as over the screen", async () => {
    const { boardId, screenId, link, mood, words } = await three();
    const whole = await proposed(app, link, boardId, {
      screen: "home.html",
      name: "Tout",
      layout: [{ file: screenHtml("Accueil", "<main>Refait</main>") }],
    });
    const recipe = { mood: mood.id, layout: whole.id, content: words.id };
    const revisions = { [mood.id]: 1, [whole.id]: 1, [words.id]: 1 };
    const one = await made(boardId, { screen: screenId, ...recipe, revisions, name: "Mélange" });
    expect(one.screens[0]?.whole).toBe(true);
    const page = await pageAt(one.screens[0]?.url);
    expect(page).toContain("<main>Refait</main>");
    expect(page).toContain("--paper:#0000ff");
  });

  it("stands on what the screen was while another is kept: the two never add up", async () => {
    const { boardId, screenId, mood, layout, words } = await three();
    expect((await decide(layout.id, 1, "kept")).status).toBe(200);
    const recipe = { mood: mood.id, content: words.id };
    const shown = await mixed(boardId, { screen: screenId, ...recipe });
    const page = await pageAt(shown.screens[0]?.url);
    expect(page).toContain("Deux mots");
    expect(page).not.toContain("Ce soir");
    const one = await made(boardId, {
      screen: screenId,
      ...recipe,
      revisions: { [mood.id]: 2, [words.id]: 2 },
      name: "A × C",
    });
    expect(one.screens[0]?.changed).toBe(false);
    expect(await pageAt(one.screens[0]?.url)).not.toContain("Ce soir");
  });

  it("refuses what changes nothing, a revision not read, and a proposal of another place", async () => {
    const { boardId, screenId, link, mood } = await three();
    const cart = await proposed(app, link, boardId, {
      screen: "cart.html",
      name: "Panier",
      mood: { "--paper": "#111" },
    });
    const body = { screen: screenId, name: "x" };
    expectFail((await write(boardId, { ...body, revisions: {} })).json, "VALIDATION_ERROR");
    const stale = await write(boardId, { ...body, mood: mood.id, revisions: { [mood.id]: 2 } });
    expect(stale.status).toBe(412);
    const unread = await write(boardId, { ...body, mood: mood.id, revisions: {} });
    expectFail(unread.json, "VALIDATION_ERROR");
    const other = { ...body, mood: cart.id, revisions: { [cart.id]: 1 } };
    expect((await write(boardId, other)).status).toBe(404);
    expect(await db.$count(proposals)).toBe(4);
  });

  it("reaches no other board: its screens, and its proposals by a page's address", async () => {
    const { boardId, screenId, org, mood } = await three();
    const far = await maquettesOf(org.id);
    expect((await read(far.boardId, { screen: screenId, mood: mood.id })).status).toBe(404);
    const [on] = (await mixed(boardId, { screen: screenId, mood: mood.id })).screens;
    const url = on?.url ?? "";
    expect(await pageAt(url.replace(mood.id, crypto.randomUUID()))).toBeNull();
    expect(await pageAt(url.replace("home.html", "cart.html"))).toBeNull();
    expect(await pageAt(url.replace(mood.id, "x"))).toBeNull();
  });
});
