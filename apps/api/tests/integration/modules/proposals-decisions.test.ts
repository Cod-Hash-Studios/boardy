import { beforeEach, describe, expect, it } from "bun:test";
import type { ProposalDecisionDTO, ProposalDTO } from "@app/types/modules/proposals/dto";
import { eq } from "drizzle-orm";
import {
  auditLog,
  proposalScreens,
  proposals,
  screenFileRefs,
  screens,
} from "../../../src/db/schema";
import { grantAccess } from "../../../src/db/tenant";
import { boundsOf } from "../../../src/modules/screens/queries";
import { sweepCandidates } from "../../../src/modules/storage/queries";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser } from "../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../helpers/db";
import { insertTestAgentLink, insertTestZone } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { DELETE, GET, PUT, withAgent, withAuth, withRevision } from "../../helpers/request";
import { pageAt, proposed, signedInHome, writeScreen } from "../../helpers/screen-proposals";
import { screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

const home = () => signedInHome(app);

const HOME = "home.html";
const LIGHT = {
  screen: HOME,
  name: "Le matin",
  mood: { "--ink": "#123456" },
  content: [{ element: "h1", text: "Bonjour" }],
};

const answered = (id: string, body: object, options = withRevision(1)) =>
  PUT(app, `/api/v1/proposals/${id}/decision`, body, options);
async function decided(id: string, body: object, revision = 1): Promise<ProposalDTO> {
  const { status, json } = await answered(id, body, withRevision(revision));
  if (status !== 200) throw new Error(`the decision answered ${status}: ${JSON.stringify(json)}`);
  expectSuccess<ProposalDTO>(json);
  return json.data;
}
const read = async <T>(path: string): Promise<T> => {
  const { status, json } = await GET(app, path, withAuth());
  expect(status).toBe(200);
  expectSuccess<T>(json);
  return json.data;
};
const listed = (boardId: string) => read<ProposalDTO[]>(`/api/v1/boards/${boardId}/proposals`);
const journal = (boardId: string) =>
  read<ProposalDecisionDTO[]>(`/api/v1/boards/${boardId}/decisions`);
const one = async (boardId: string, letter: string) => {
  const found = (await listed(boardId)).find((proposal) => proposal.letter === letter);
  if (!found) throw new Error(`no proposal ${letter}`);
  return found;
};
const urlOf = (proposal: ProposalDTO, path = HOME) =>
  proposal.screens.find((screen) => screen.path === path)?.url;
/** The screen's own page: a proposal's address, without the proposal. */
const live = async (proposal: ProposalDTO, path = HOME) =>
  pageAt(urlOf(proposal, path)?.split("?")[0]);
const screenRow = async (path = HOME) => {
  const [row] = await db.select().from(screens).where(eq(screens.path, path));
  if (!row) throw new Error(`no ${path}`);
  return row;
};

describe("PRP-10: a person keeps a proposal", () => {
  it("writes what it shows in the screen, a version as any, and discards the others", async () => {
    const { boardId, link, user } = await home();
    const a = await proposed(app, link, boardId);
    await proposed(app, link, boardId, LIGHT);
    const shown = await pageAt(urlOf(a));
    const before = await screenRow();
    const kept = await decided(a.id, { state: "kept", reason: "On voit la salle" });
    expect(kept).toMatchObject({
      state: "kept",
      revision: 2,
      decision: {
        reason: "On voit la salle",
        by: { id: user.id, agent: null },
        said: null,
      },
    });
    expect(kept.screens).toMatchObject([{ changed: false, lost: [] }]);
    const row = await screenRow();
    expect(row.contentRevision).toBeGreaterThan(before.contentRevision);
    expect(row.fileIds?.ids?.length).toBeGreaterThan(0);
    const page = await live(kept);
    expect(page).toContain("Bonsoir</h1>");
    expect(page).toContain("--paper:#101010;");
    // What was judged is what is written, but the file's own SHA-256 on the page's script.
    const bare = (html: string | null) => html?.replace(/[0-9a-f]{64}/g, "");
    expect(bare(page)).toBe(bare(shown));
    expect(await one(boardId, "B")).toMatchObject({
      state: "discarded",
      revision: 2,
      decision: { reason: "", by: { id: user.id } },
    });
    const acts = (await db.select().from(auditLog)).map((entry) => entry.action);
    expect(acts).toContain("proposal.kept");
    expect(acts).toContain("screen.written");
  });

  it("asks for no reason, and names the revision read", async () => {
    const { boardId, link } = await home();
    const { id } = await proposed(app, link, boardId);
    expect((await answered(id, { state: "kept" }, withAuth())).status).toBe(428);
    expect((await answered(id, { state: "kept" }, withRevision(9))).status).toBe(412);
    expect((await answered(id, { state: "lost" })).status).toBe(400);
    expect((await decided(id, { state: "discarded" })).decision?.reason).toBe("");
    expect((await screenRow()).contentRevision).toBe(1);
  });

  it("goes over nothing written since, unless it is told to", async () => {
    const { boardId, link } = await home();
    const a = await proposed(app, link, boardId);
    const whole = await proposed(app, link, boardId, {
      screen: HOME,
      name: "Refait",
      layout: [{ file: screenHtml("Refait") }],
    });
    await writeScreen(app, link, boardId, HOME, screenHtml("Accueil", "<p>Neuf</p>"));
    for (const { id } of [a, whole]) {
      const { status, json } = await answered(id, { state: "kept" });
      expect(status).toBe(409);
      expectFail(json, "CONFLICT");
    }
    expect(await live(await one(boardId, "A"))).toContain("<p>Neuf</p>");
    const kept = await decided(whole.id, { state: "kept", overwrite: true });
    expect(await live(kept)).toContain("Refait</h1>");
  });

  it("is put on what was written since where it still can be", async () => {
    const { boardId, link } = await home();
    const { id } = await proposed(app, link, boardId, LIGHT);
    await writeScreen(app, link, boardId, HOME, screenHtml("Accueil", "<p>Neuf</p>"));
    const page = await live(await decided(id, { state: "kept" }));
    expect(page).toContain("Bonjour</h1>");
    expect(page).toContain("<p>Neuf</p>");
  });

  it("keeps every screen of a section's proposal", async () => {
    const { boardId, link, org, pageId } = await home();
    const section = await insertTestZone(org.id, pageId, { name: "Achat", w: 900, h: 900 });
    await db.update(screens).set({ parentNodeId: section });
    const both = await proposed(app, link, boardId, {
      section: section,
      name: "Vert",
      mood: { "--paper": "#0a0" },
    });
    const cart = await proposed(app, link, boardId, {
      section: section,
      name: "Panier",
      content: [{ screen: "cart.html", element: "h1", text: "Mon panier" }],
    });
    const kept = await decided(both.id, { state: "kept" });
    for (const path of ["cart.html", HOME]) expect(await live(kept, path)).toContain("#0a0");
    // Another kept instead: the screen it says nothing of is what it was, too.
    await decided(cart.id, { state: "kept" }, 2);
    for (const path of ["cart.html", HOME]) expect(await live(kept, path)).not.toContain("#0a0");
    expect(await live(kept, "cart.html")).toContain("Mon panier</h1>");
  });
});

describe("PRP-11: decided otherwise", () => {
  it("shows each as it was, whatever is kept, and never adds two up", async () => {
    const { boardId, link } = await home();
    const a = await proposed(app, link, boardId);
    const b = await proposed(app, link, boardId, LIGHT);
    await decided(a.id, { state: "kept" });
    const other = await one(boardId, "B");
    expect(other.screens).toMatchObject([{ changed: false, lost: [] }]);
    const page = await pageAt(urlOf(other));
    expect(page).toContain("Bonjour</h1>");
    expect(page).not.toContain("#101010");
    const kept = await decided(b.id, { state: "kept" }, 2);
    expect(await live(kept)).not.toContain("#101010");
    expect(await live(kept)).toContain("#123456");
    expect((await one(boardId, "A")).state).toBe("discarded");
    // A new one is written against what is kept, and stands on it.
    const c = await proposed(app, link, boardId, {
      screen: HOME,
      name: "Neuf",
      mood: { "--gap": "4px" },
    });
    expect(await pageAt(urlOf(c))).toContain("#123456");
  });

  it("opened again, gives the screen back what it was, but what was written since", async () => {
    const { boardId, link } = await home();
    const a = await proposed(app, link, boardId);
    await decided(a.id, { state: "kept" });
    const open = await decided(a.id, { state: "open" }, 2);
    expect(open).toMatchObject({ state: "open", decision: null, revision: 3 });
    expect(await live(open)).toContain("Accueil</h1>");
    expect((await db.select().from(proposalScreens))[0]?.beforeKey).toBeNull();

    await decided(a.id, { state: "kept" }, 3);
    await writeScreen(app, link, boardId, HOME, screenHtml("Tout neuf"));
    await decided(a.id, { state: "discarded" }, 4);
    expect(await live(open)).toContain("Tout neuf</h1>");
  });

  it("PRP-08: written again once kept, still gives the screen back what it was before", async () => {
    const { boardId, link } = await home();
    const a = await proposed(app, link, boardId);
    expect((await decided(a.id, { state: "kept" })).inPlace).toBe(false);
    const again = async (revision: number) => {
      const { screen: _, ...body } = LIGHT;
      const { status, json } = await PUT(
        app,
        `/api/v1/proposals/${a.id}`,
        body,
        withRevision(revision),
      );
      expect(status).toBe(200);
      expectSuccess<ProposalDTO>(json);
      return json.data;
    };
    expect(await again(2)).toMatchObject({ state: "open", inPlace: true });
    expect(await live(a)).toContain("Bonsoir</h1>");
    expect(await decided(a.id, { state: "open" }, 3)).toMatchObject({ inPlace: false });
    expect(await live(a)).toContain("Accueil</h1>");

    // Kept again on what it left itself: what was there before the first time is not lost.
    await decided(a.id, { state: "kept" }, 4);
    await again(5);
    await decided(a.id, { state: "kept" }, 6);
    expect(await live(a)).toContain("Bonjour</h1>");
    await decided(a.id, { state: "discarded" }, 7);
    expect(await live(a)).toContain("Accueil</h1>");
  });

  it("opened again, leaves the others standing on the version they were written against", async () => {
    const { boardId, link } = await home();
    const whole = await proposed(app, link, boardId, {
      screen: HOME,
      name: "Refait",
      layout: [{ file: screenHtml("Refait") }],
    });
    // Its element is given an id: the screen's file is another, and the same version.
    const b = await proposed(app, link, boardId, LIGHT);
    await decided(b.id, { state: "kept" });
    await decided(b.id, { state: "open" }, 2);
    expect((await one(boardId, "A")).screens).toMatchObject([{ changed: false }]);
    expect((await decided(whole.id, { state: "kept" }, 2)).state).toBe("kept");
  });

  it("says another reason without writing the screen again", async () => {
    const { boardId, link } = await home();
    const { id } = await proposed(app, link, boardId);
    await decided(id, { state: "kept" });
    const { contentRevision } = await screenRow();
    const again = await decided(id, { state: "kept", reason: "Plus net" }, 2);
    expect(again.decision?.reason).toBe("Plus net");
    expect((await screenRow()).contentRevision).toBe(contentRevision);
  });

  it("PRP-08: written again, it is open, and its screen stays", async () => {
    const { boardId, link } = await home();
    const { id } = await proposed(app, link, boardId);
    await decided(id, { state: "kept", reason: "Oui" });
    const { status, json } = await PUT(
      app,
      `/api/v1/proposals/${id}`,
      { name: "Encore", mood: { "--paper": "#222" } },
      withRevision(2),
    );
    expect(status).toBe(200);
    expectSuccess<ProposalDTO>(json);
    expect(json.data).toMatchObject({ state: "open", decision: null });
    expect(await live(json.data)).toContain("Bonsoir</h1>");
  });
});

describe("PRP-12: an agent hands a decision on, and takes none", () => {
  it("is refused with no word of its person's, and signed by both with them", async () => {
    const { boardId, link, user } = await home();
    const { id } = await proposed(app, link, boardId);
    const agent = withAgent(link.secret, { headers: { "if-match": '"1"' } });
    const alone = await answered(id, { state: "kept", reason: "Je préfère" }, agent);
    expect(alone.status).toBe(400);
    expectFail(alone.json, "VALIDATION_ERROR");
    expect((await one(boardId, "A")).state).toBe("open");
    const { status, json } = await answered(id, { state: "kept", said: "garde la A" }, agent);
    expect(status).toBe(200);
    expectSuccess<ProposalDTO>(json);
    expect(json.data.decision).toMatchObject({
      by: { id: user.id, agent: "Claude Code · MacBook" },
      said: "garde la A",
    });
    // Taken back by hand, in one gesture.
    expect(await live(await decided(id, { state: "open" }, 2))).toContain("Accueil</h1>");
  });

  it("is closed to a link that may write no screen", async () => {
    const { boardId, link, org, projectId, user } = await home();
    const { id } = await proposed(app, link, boardId);
    const reader = await insertTestAgentLink(user.id, org.id, {
      projects: [projectId],
      capabilities: ["comment"],
    });
    const { status } = await answered(
      id,
      { state: "kept", said: "garde" },
      withAgent(reader.secret, { headers: { "if-match": '"1"' } }),
    );
    expect(status).toBe(403);
  });
});

describe("PRP-13: a board's decisions", () => {
  it("lists what was decided and why, the last first, but what waits in the archives", async () => {
    const { boardId, link } = await home();
    const a = await proposed(app, link, boardId);
    const b = await proposed(app, link, boardId, LIGHT);
    expect(await journal(boardId)).toEqual([]);
    await decided(b.id, { state: "discarded", reason: "Trop clair" });
    await decided(a.id, { state: "kept", reason: "On voit la salle" });
    const lines = await journal(boardId);
    expect(lines.map((line) => [line.letter, line.state, line.decision.reason])).toEqual([
      ["A", "kept", "On voit la salle"],
      ["B", "discarded", "Trop clair"],
    ]);
    expect(lines[0]?.screens).toMatchObject([{ path: HOME, title: "home" }]);
    const statements = await countStatements(() => journal(boardId));
    const c = await proposed(app, link, boardId, { ...LIGHT, name: "C" });
    await decided(c.id, { state: "discarded" });
    expect(await countStatements(() => journal(boardId))).toEqual(statements);
    await db.update(screens).set({ archivedAt: new Date() });
    expect(await journal(boardId)).toEqual([]);
  });
});

describe("PRP-05: what a screen was, while a proposal is kept", () => {
  it("stays in the store, counts in the organization's room, and goes with the proposal", async () => {
    const { boardId, link, org } = await home();
    const grant = grantAccess(org.id, "job-payload");
    const { id } = await proposed(app, link, boardId, LIGHT);
    await writeScreen(app, link, boardId, HOME, screenHtml("Accueil", "<p>Neuf</p>"));
    const was = await screenRow();
    const before = (await boundsOf(grant)).bytes;
    await decided(id, { state: "kept" });
    const now = await screenRow();
    expect((await boundsOf(grant)).bytes).toBe(before + now.sizeBytes);
    // A version of the board may hold it too: here the proposal alone does.
    await db.delete(screenFileRefs).where(eq(screenFileRefs.fileKey, was.fileKey));
    const swept = async () => (await sweepCandidates(0, 5, null, 100)).map((object) => object.key);
    expect(await swept()).not.toContain(was.fileKey);
    expect((await DELETE(app, `/api/v1/proposals/${id}`, withRevision(2))).status).toBe(204);
    expect(await db.$count(proposals)).toBe(0);
    expect(await swept()).toContain(was.fileKey);
    expect((await screenRow()).fileSha256).toBe(now.fileSha256);
  });
});
