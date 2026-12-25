import { beforeEach, describe, expect, it } from "bun:test";
import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import { eq, sql } from "drizzle-orm";
import { env } from "../../../src/config/env";
import {
  auditLog,
  boardNodes,
  boards,
  projects,
  proposalOpinions,
  proposals,
  screens,
} from "../../../src/db/schema";
import { consumeThrottle } from "../../../src/modules/rate-limit";
import { boardToken, clientToken, exportToken } from "../../../src/modules/screens/addresses";
import { createScreensOrigin } from "../../../src/modules/screens/listener";
import { clientFiles } from "../../../src/modules/screens/origin";
import { expectSuccess } from "../../helpers/assertions";
import { clearTestUser } from "../../helpers/auth-mock";
import { countStatements, db, resetDb, whileLocked } from "../../helpers/db";
import { sendsJobs } from "../../helpers/jobs";
import { securityEventsDuring } from "../../helpers/logs";
import { DELETE, GET, keyed, POST, PUT, withAuth } from "../../helpers/request";
import {
  clientLink,
  HERO,
  pageAt,
  pageSeenBy,
  proposed,
  seenBy,
  sendOpinion,
  signedInHome,
  versionSeen,
  writeScreen,
} from "../../helpers/screen-proposals";
import { base64, ONE_PIXEL_PNG, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** What a review of the client's link tried to break, one test per defect it proved. */

const app = createTestApp();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

const MOOD = { screen: "home.html", name: "Nuit", mood: { "--paper": "#101010" } };

const world = () => signedInHome(app);

/** One proposal behind the home, and a client's link to it. */
async function shown(body: object = MOOD) {
  const made = await world();
  const a = await proposed(app, made.link, made.boardId, body);
  return { ...made, a, ...(await clientLink(made.org.id, made.boardId, [a.screenId ?? ""])) };
}

/** Whether the opinion of a proposal is of what it shows no more, on the board and to the client. */
async function staleness(boardId: string, token: string, id: string) {
  const { json } = await GET(app, `/api/v1/boards/${boardId}/proposals`, withAuth());
  expectSuccess<ProposalDTO[]>(json);
  const onBoard = json.data.find((one) => one.id === id)?.opinions.map((one) => one.stale);
  return [onBoard, (await seenBy(app, token)).places[0]?.opinion?.stale];
}

async function decided(id: string, state: "kept" | "discarded") {
  const headers = { "if-match": '"1"', "sec-fetch-site": "same-origin" };
  const at = `/api/v1/proposals/${id}/decision`;
  expect((await PUT(app, at, { state }, withAuth({ headers }))).status).toBe(200);
}

describe("PRP-20: an opinion is of what the client looked at", () => {
  it("its screen written again since, it says so, and one of the page before is refused", async () => {
    const { token, a, boardId, link } = await shown();
    const version = await versionSeen(app, token, a.id);
    expect((await sendOpinion(app, { token, proposal: a.id })).status).toBe(204);
    expect(await staleness(boardId, token, a.id)).toEqual([[false], false]);
    await writeScreen(app, link, boardId, "home.html", screenHtml("Tout autre chose", HERO));
    expect(await pageAt(await pageSeenBy(app, token))).toContain("Tout autre chose</h1>");
    expect(await staleness(boardId, token, a.id)).toEqual([[true], true]);
    expect((await sendOpinion(app, { token, proposal: a.id, version })).status).toBe(409);
    expect((await sendOpinion(app, { token, proposal: a.id })).status).toBe(204);
    expect(await staleness(boardId, token, a.id)).toEqual([[false], false]);
  });

  it("the sheet its page loads written again since, it says so", async () => {
    const { token, a, projectId, link, boardId } = await shown();
    const sheet = async (css: string) => {
      const at = `/api/v1/projects/${projectId}/variables`;
      expect((await PUT(app, at, { css, overwrite: true }, keyed(link))).status).toBe(200);
    };
    await sheet(":root{--ink:#111}");
    const loads = `<link rel="stylesheet" href="variables.css">${HERO}`;
    await writeScreen(app, link, boardId, "home.html", screenHtml("Accueil", loads));
    await sendOpinion(app, { token, proposal: a.id });
    expect(await staleness(boardId, token, a.id)).toEqual([[false], false]);
    await sheet(":root{--ink:#f0f}");
    expect(await staleness(boardId, token, a.id)).toEqual([[true], true]);
  });

  it("a part its page shows written again since, it says so", async () => {
    const { link, boardId, org } = await world();
    const part = async (html: string) => {
      const at = `/api/v1/boards/${boardId}/parts/nav.html`;
      expect((await PUT(app, at, { html, overwrite: true }, keyed(link))).status).toBe(200);
    };
    await part("<nav>Menu un</nav>");
    const nav = `<boardy-part src="parts/nav.html"></boardy-part>${HERO}`;
    await writeScreen(app, link, boardId, "home.html", screenHtml("Accueil", nav));
    const a = await proposed(app, link, boardId, MOOD);
    const { token } = await clientLink(org.id, boardId, [a.screenId ?? ""]);
    await sendOpinion(app, { token, proposal: a.id });
    await part("<nav>Menu deux</nav>");
    expect(await pageAt(await pageSeenBy(app, token))).toContain("Menu deux");
    expect(await staleness(boardId, token, a.id)).toEqual([[true], true]);
  });

  it("one of its section's screens in the archives since, it says so", async () => {
    const { link, boardId, org, pageId } = await world();
    const place = { x: 0, y: 0, w: 900, h: 900, depth: 0 };
    const [section] = await db
      .insert(boardNodes)
      .values({ organizationId: org.id, pageId, kind: "zone", name: "Achat", ...place })
      .returning({ id: boardNodes.id });
    await db.update(screens).set({ parentNodeId: section?.id ?? null });
    const { name, mood } = MOOD;
    const both = await proposed(app, link, boardId, { section: section?.id, name, mood });
    const { token } = await clientLink(org.id, boardId, [section?.id ?? ""]);
    expect((await seenBy(app, token)).places[0]?.proposals[0]?.pages).toHaveLength(2);
    await sendOpinion(app, { token, proposal: both.id });
    const [cart] = await db.select().from(screens).where(eq(screens.path, "cart.html"));
    await DELETE(app, `/api/v1/screens/${cart?.id}`, withAuth());
    expect((await seenBy(app, token)).places[0]?.proposals[0]?.pages).toHaveLength(1);
    expect(await staleness(boardId, token, both.id)).toEqual([[true], true]);
  });

  it("kept, its proposal's opinion stays the one it was, though the keeping writes its screen", async () => {
    const { token, a, boardId } = await shown();
    await sendOpinion(app, { token, proposal: a.id, words: "Oui" });
    await decided(a.id, "kept");
    // Decided of, the client is shown it no more, and the board still reads what they said.
    expect(await staleness(boardId, token, a.id)).toEqual([[false], undefined]);
  });
});

describe("PRP-20: an opinion is one, whatever is sent", () => {
  it("said again as it was, it records nothing more", async () => {
    const { token, a } = await shown();
    const entries = () => db.$count(auditLog, eq(auditLog.action, "proposal.opinion_sent"));
    const say = async (words: string) =>
      expect((await sendOpinion(app, { token, proposal: a.id, words })).status).toBe(204);
    for (let sent = 0; sent < 3; sent++) await say("Oui");
    expect(await entries()).toBe(1);
    await say("Oui, avec plus d'air");
    expect(await entries()).toBe(2);
  });

  it("refused, it spends nothing of what its link may say", async () => {
    const { token, a } = await shown();
    const from = (address: string, version: string) => {
      const headers = { "x-forwarded-for": address };
      const body = { token, proposal: a.id, version };
      return POST(app, "/api/v1/public/proposals/opinions", body, { headers });
    };
    for (let sent = 0; sent < 60; sent++)
      expect((await from("198.51.100.1", "9.old")).status).toBe(409);
    const version = await versionSeen(app, token, a.id);
    expect((await from("203.0.113.9", version)).status).toBe(204);
  });

  it("holding a character no text has, it is refused, never a fault", async () => {
    const { token, a, boardId } = await shown();
    const said = await sendOpinion(app, { token, proposal: a.id, words: "a\u0000b" });
    expect(said.status).toBe(400);
    const headers = { "idempotency-key": crypto.randomUUID() };
    const body = { name: "Lé\u0000a", places: [a.screenId], days: 7 };
    const at = `/api/v1/boards/${boardId}/proposal-links`;
    expect((await POST(app, at, body, withAuth({ headers }))).status).toBe(400);
  });
});

describe("PRP-19: what is closed is closed", () => {
  /** An opinion that waits on its proposal's row while its place closes under it. */
  async function sayWhile(
    close: (made: Awaited<ReturnType<typeof shown>>) => Promise<unknown>,
  ): Promise<{ status: number; kept: number }> {
    const made = await shown();
    const { token, a } = made;
    const version = await versionSeen(app, token, a.id);
    const { status } = await whileLocked(
      (tx) => tx`select id from proposal where id = ${a.id} for update`,
      () => sendOpinion(app, { token, proposal: a.id, version, words: "Trop tard" }),
      { waiters: 1, meanwhile: async () => void (await close(made)) },
    );
    return { status, kept: await db.$count(proposalOpinions) };
  }
  it("an opinion under way as its link is taken back is refused", async () => {
    const told = await sayWhile(async ({ linkId }) => {
      const { status } = await DELETE(app, `/api/v1/proposal-links/${linkId}`, withAuth());
      expect(status).toBe(204);
    });
    expect(told).toEqual({ status: 404, kept: 0 });
  });

  it("an opinion under way as its board leaves for the archives is refused", async () => {
    const told = await sayWhile(({ boardId }) =>
      db.update(boards).set({ archivedAt: sql`now()` }).where(eq(boards.id, boardId)),
    );
    expect(told).toEqual({ status: 404, kept: 0 });
  });

  it("an opinion under way as its project leaves for the archives is refused", async () => {
    const told = await sayWhile(({ projectId }) =>
      db.update(projects).set({ archivedAt: sql`now()` }).where(eq(projects.id, projectId)),
    );
    expect(told).toEqual({ status: 404, kept: 0 });
  });

  it("its screen in the archives, a proposal takes no opinion, and its address serves nothing", async () => {
    const { token, a, projectId, link } = await shown();
    const project = `/api/v1/projects/${projectId}`;
    const css = ":root{--fond:url(assets/fond.png)}";
    await PUT(app, `${project}/variables`, { css, overwrite: true }, keyed(link));
    const data = base64(ONE_PIXEL_PNG);
    await PUT(app, `${project}/assets/fond.png`, { mediaType: "image/png", data }, keyed(link));
    const url = await pageSeenBy(app, token);
    const version = await versionSeen(app, token, a.id);
    const served = async () => {
      const files: string[] = [];
      for (const path of ["home.html", "variables.css", "assets/fond.png"])
        if ((await pageAt(new URL(path, url).href)) !== null) files.push(path);
      return files;
    };
    expect(await served()).toHaveLength(3);
    await DELETE(app, `/api/v1/screens/${a.screenId}`, withAuth());
    expect((await seenBy(app, token)).places).toEqual([]);
    expect((await sendOpinion(app, { token, proposal: a.id, version })).status).toBe(404);
    expect(await served()).toEqual([]);
  });

  it("no link is made to a place with nothing open, nor to one whose screen is in the archives", async () => {
    const { a, boardId, link } = await shown();
    const cart = await proposed(app, link, boardId, { ...MOOD, screen: "cart.html" });
    const make = async (place: string | null) => {
      const headers = { "idempotency-key": crypto.randomUUID() };
      const body = { name: "Léa", places: [place], days: 7 };
      const at = `/api/v1/boards/${boardId}/proposal-links`;
      return (await POST(app, at, body, withAuth({ headers }))).status;
    };
    expect(await make(a.screenId)).toBe(201);
    await decided(a.id, "discarded");
    expect(await make(a.screenId)).toBe(404);
    expect(await make(cart.screenId)).toBe(201);
    await DELETE(app, `/api/v1/screens/${cart.screenId}`, withAuth());
    expect(await make(cart.screenId)).toBe(404);
  });
});

describe("PRP-19: a page's address serves its page, and says nothing more", () => {
  it("tells no organization, board or project", async () => {
    const { token, org, boardId, projectId } = await shown();
    const url = await pageSeenBy(app, token);
    const signed = Buffer.from(url.split("/c/")[1]?.split(".")[0] ?? "", "base64url").toString();
    expect(signed).toStartWith("c.");
    for (const hidden of [org.id, boardId, projectId]) expect(signed).not.toContain(hidden);
  });

  it("gives an asset its page names, never one another site's address ends by", async () => {
    const img = (src: string) => `<img src="${src}" alt="">`;
    const { projectId, link, token } = await shown({
      ...MOOD,
      layout: [
        {
          element: ".hero",
          html: `<div>${img("./assets/own.png")}${img("https://cdn.example.com/assets/secret.png")}</div>`,
        },
      ],
    });
    const data = base64(ONE_PIXEL_PNG);
    for (const name of ["own", "secret"]) {
      const at = `/api/v1/projects/${projectId}/assets/${name}.png`;
      const put = await PUT(app, at, { mediaType: "image/png", data }, keyed(link));
      expect(put.status).toBe(200);
    }
    const url = await pageSeenBy(app, token);
    expect(await pageAt(new URL("assets/own.png", url).href)).not.toBeNull();
    expect(await pageAt(new URL("assets/secret.png", url).href)).toBeNull();
  });

  it("no other kind of signed token opens it, nor does its own open theirs", async () => {
    const { org, boardId, projectId, a, linkId } = await shown();
    const origin = new URL(env.SCREENS_ORIGIN).origin;
    const board = boardToken({ organizationId: org.id, boardId, projectId });
    const client = clientToken({ linkId, proposalId: a.id, screenId: a.screenId ?? "" });
    const file = exportToken({ organizationId: org.id, exportId: a.id, expires: 4e9 });
    expect(await pageAt(`${origin}/c/${client}/home.html`)).not.toBeNull();
    expect(await pageAt(`${origin}/b/${board}/home.html`)).not.toBeNull();
    for (const at of [
      `/c/${board}/home.html`,
      `/c/${file}/home.html`,
      `/b/${client}/home.html`,
      `/x/${client}/home.html`,
      `/c/${client}x/home.html`,
    ])
      expect([at.slice(0, 3), await pageAt(`${origin}${at}`)]).toEqual([at.slice(0, 3), null]);
  });
});

it("PRP-19: a link's token is in no line logged, answered or refused", async () => {
  const { token, a } = await shown();
  const logging = createTestApp({ logger: true });
  const { lines } = await securityEventsDuring(async () => {
    await GET(logging, `/api/v1/public/proposals?token=${token}`);
    await GET(logging, `/api/v1/public/proposals?token=${token}x`);
    await sendOpinion(logging, { token, proposal: a.id, version: "9.old" });
    await sendOpinion(logging, { token, proposal: a.id, version: "9.old", words: "\u0000" });
  });
  expect(lines.length).toBeGreaterThanOrEqual(4);
  expect(lines.join("\n")).not.toContain(token);
});

describe("PRP-19: a client's link under weight", () => {
  it("the files asked through one link are bounded by the minute", async () => {
    const { token, linkId, boardId, org, a } = await shown();
    const url = await pageSeenBy(app, token);
    const origin = createScreensOrigin();
    expect((await origin.request(url)).status).toBe(200);
    const { key, rule } = clientFiles(linkId);
    await consumeThrottle(key, rule, rule.limit);
    const refused = await origin.request(url);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    // Another link's holders are not held by it.
    const other = await clientLink(org.id, boardId, [a.screenId ?? ""]);
    expect((await origin.request(await pageSeenBy(app, other.token))).status).toBe(200);
  });

  it("a place stays shown however many proposals the rest of its board holds", async () => {
    const { token, org, boardId, a, pageId } = await shown();
    await db.execute(`
      insert into screen (organization_id, board_id, page_id, title, path, file_key, file_sha256, size_bytes, x, y, w, h)
      select '${org.id}', '${boardId}', '${pageId}', 'f', 'f-' || n || '.html', (select file_key from screen where id = '${a.screenId}'), '0', 0, 0, 0, 390, 844
      from generate_series(1, 20) n`);
    await db.execute(`
      insert into proposal (organization_id, board_id, screen_id, letter, name, note, difference, size_bytes, created_at)
      select '${org.id}', '${boardId}', s.id, chr(64 + n), 'x', '', '{"mood":{},"layout":[],"content":[]}', 2, now() + interval '1 minute'
      from screen s, generate_series(1, 25) n where s.title = 'f'`);
    expect(await db.$count(proposals)).toBe(PROPOSAL_LIMITS.listed + 1);
    expect((await seenBy(app, token)).places).toHaveLength(1);
  });

  it("a read of all a link may show takes as many statements as one of a single place", async () => {
    const { org, boardId, a, pageId } = await shown();
    const [places, each, wide] = [10, 20, 40]; // The bounds: 20 places, 26 proposals, 40 screens.
    await db.execute(`
      insert into screen (organization_id, board_id, page_id, title, path, file_key, file_sha256, size_bytes, x, y, w, h)
      select '${org.id}', '${boardId}', '${pageId}', 's' || ((n - 1) / ${wide}), 'f-' || n || '.html', (select file_key from screen where id = '${a.screenId}'), '0', 0, 0, n, 390, 844
      from generate_series(1, ${places * wide}) n`);
    const sections = Array.from({ length: places }, () => crypto.randomUUID());
    for (const [index, id] of sections.entries())
      await db.execute(`
        with made as (
          insert into proposal (organization_id, board_id, section_id, letter, name, note, difference, size_bytes, created_at)
          select '${org.id}', '${boardId}', '${id}', chr(64 + n), 'x', '', '{"mood":{"--a":"1"},"layout":[],"content":[]}', 2, now()
          from generate_series(1, ${each}) n returning id)
        insert into proposal_screen (organization_id, proposal_id, screen_id, base_key, base_sha256, base_bytes, elements)
        select '${org.id}', made.id, s.id, s.file_key, '0', 0, '[]' from made, screen s where s.title = 's${index}'`);
    const { token } = await clientLink(org.id, boardId, sections);
    const { places: read } = await seenBy(app, token);
    expect(read.map((one) => one.proposals.length)).toEqual(sections.map(() => each));
    expect(new Set(read.flatMap((one) => one.proposals.map(({ pages }) => pages.length)))).toEqual(
      new Set([wide]),
    );
    const alone = await clientLink(org.id, boardId, sections.slice(0, 1));
    expect(await countStatements(() => seenBy(app, token))).toBe(
      await countStatements(() => seenBy(app, alone.token)),
    );
  });
});
