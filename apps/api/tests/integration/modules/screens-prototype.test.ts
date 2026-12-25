import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type {
  BoardPlayDTO,
  PageDTO,
  PublicBoardDTO,
  PublicLinkDTO,
} from "@app/types/modules/boards/dto";
import type { BoardCopyDTO, BoardOutlineDTO, ScreenDTO } from "@app/types/modules/screens/dto";
import { eq } from "drizzle-orm";
import { screens } from "../../../src/db/schema";
import { fillLoads } from "../../../src/modules/screens/maintenance";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestUser,
} from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { GET, PATCH, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import { maquettesOf, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** How a page's prototype goes: its links read in its files (PRO-11), the screen it starts at (PRO-12). */
const app = createTestApp();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

type Answer<T> = ApiResponse<T> & { code?: string };

const fresh = () => ({ "idempotency-key": crypto.randomUUID() });

async function world() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
  const board = `/api/v1/boards/${made.boardId}`;
  const ids = new Map<string, string>();
  const write = async (path: string, html: string) => {
    const answer = await PUT<Answer<{ id: string }>>(
      app,
      `${board}/${path}`,
      { html },
      withAgent(link.secret, { headers: fresh() }),
    );
    expect(answer.status).toBe(200);
    return answer.json.data.id;
  };
  const nameOf = (id: string | null) =>
    [...ids].find(([, one]) => one === id)?.[0] ?? (id ? "another" : null);
  const play = async (at = board, pageId?: string) =>
    (
      await GET<Answer<BoardPlayDTO>>(
        app,
        `${at}/play${pageId ? `?page=${pageId}` : ""}`,
        withAuth(),
      )
    ).json.data;
  return {
    ...made,
    board,
    ids,
    play,
    asViewer: async () => {
      const viewer = await insertTestUser();
      await addTestMember(org.id, viewer.id, "viewer");
      await setTestUser(viewer, createTestSession(viewer.id, { activeOrganizationId: org.id }));
    },
    part: (name: string, html: string) => write(`parts/${name}.html`, html),
    screen: async (name: string, body = "") => {
      ids.set(name, await write(`screens/${name}.html`, screenHtml(name, body)));
    },
    /** The page's links, by its screens' names. */
    links: async () =>
      (await play()).prototype.links.map(({ from, to }) => `${nameOf(from)} > ${nameOf(to)}`),
    start: async () => nameOf((await play()).prototype.startId),
    change: async (name: string, body: unknown) => {
      const at = `/api/v1/screens/${ids.get(name)}`;
      const { revision } = (await GET<Answer<ScreenDTO>>(app, at, withAuth())).json.data;
      const headers = { ...fresh(), "if-match": `"${revision}"` };
      return (await PATCH<Answer<ScreenDTO>>(app, at, body, withAuth({ headers }))).status;
    },
  };
}

const LINK = (path: string) => `<a class="btn" href="${path}">Ouvrir</a>`;
const PART = (name: string) => `<boardy-part src="parts/${name}.html"></boardy-part>`;

describe("PRO-11: a page's links", () => {
  it("are read in each screen's file and in the parts it shows, once each, to its page's screens alone", async () => {
    const { part, screen, links } = await world();
    await part("tabs", `<nav>${LINK("home.html")}${LINK("./cart.html#top")}</nav>`);
    await part("shell", PART("tabs"));
    await screen("home", `${LINK("cart.html")}${LINK("cart.html?from=home")}${PART("shell")}`);
    await screen("cart", `${LINK("https://example.com/home.html")}${LINK("missing.html")}`);
    await screen("done", `${LINK("#top")}${LINK("home.html")}<!-- cart.html -->`);
    expect((await links()).sort()).toEqual(["done > home", "home > cart"]);
  });

  it("follow a file written again, and one written before links were read once the cleanup read it", async () => {
    const { screen, links } = await world();
    await screen("home", LINK("cart.html"));
    await screen("cart");
    expect(await links()).toEqual(["home > cart"]);
    await screen("home");
    expect(await links()).toEqual([]);
    await screen("cart", LINK("home.html"));
    const rows = await db.select().from(screens);
    for (const { id, fileSha256 } of rows)
      await db
        .update(screens)
        .set({ loads: { sha256: fileSha256, paths: [] } })
        .where(eq(screens.id, id));
    expect(await links()).toEqual([]);
    expect(await fillLoads()).toBe(2);
    expect(await links()).toEqual(["cart > home"]);
    expect(await fillLoads()).toBe(0);
  });
});

describe("BRD-66: a link that leads nowhere", () => {
  it("is named by its screen while the board holds no such screen, on any of its pages", async () => {
    const { board, otherPageId, ids, part, play, screen, change, asViewer } = await world();
    await part("tabs", `<nav>${LINK("home.html")}${LINK("profil.html")}</nav>`);
    await screen("home", `${LINK("panier.html")}${LINK("panier.html#top")}${PART("tabs")}`);
    await screen("done", `${LINK("home.html")}${LINK("aide.html")}`);
    const broken = async () =>
      (await play()).prototype.broken
        .map(({ from, path }) => `${from === ids.get("home") ? "home" : "done"} > ${path}`)
        .sort();
    const told = async () => {
      const answer = await GET<Answer<BoardOutlineDTO>>(app, `${board}/outline`, withAuth());
      return answer.json.data.screens
        .flatMap(({ path, faults }) =>
          faults.flatMap(({ kind, named }) =>
            kind === "link_broken"
              ? named.map((one) => `${path.replace(".html", "")} > ${one}`)
              : [],
          ),
        )
        .sort();
    };
    const all = ["done > aide.html", "home > panier.html", "home > profil.html"];
    expect([await broken(), await told()]).toEqual([all, all]);
    await screen("aide");
    expect(await change("aide", { pageId: otherPageId })).toBe(200);
    expect([await broken(), await told()]).toEqual([all.slice(1), all.slice(1)]);
    // Who may only look has nobody to ask: they are told none.
    await asViewer();
    expect(await broken()).toEqual([]);
  });
});

describe("PRO-12: the screen a prototype starts at", () => {
  it("is one a page at most, chosen, moved and taken back", async () => {
    const { screen, start, change } = await world();
    await screen("home");
    await screen("cart");
    expect(await start()).toBeNull();
    expect(await change("cart", { starts: true })).toBe(200);
    expect(await start()).toBe("cart");
    expect(await change("cart", { title: "Panier" })).toBe(200);
    expect(await start()).toBe("cart");
    expect(await change("home", { starts: true })).toBe(200);
    expect(await start()).toBe("home");
    expect((await db.select().from(screens).where(eq(screens.starts, true))).length).toBe(1);
    expect(await change("home", { starts: false })).toBe(200);
    expect(await start()).toBeNull();
  });

  it("stays its page's: a screen that starts one and goes to another page starts nothing there", async () => {
    const { boardId, board, ids, screen, start, change, play } = await world();
    const page = await POST<Answer<PageDTO>>(
      app,
      `/api/v1/boards/${boardId}/pages`,
      { name: "Autre", position: 1 },
      withAuth({ headers: fresh() }),
    );
    expect(page.status).toBe(201);
    const pageId = page.json.data.id;
    await screen("home");
    await screen("cart");
    await change("cart", { starts: true });
    expect(await change("cart", { pageId })).toBe(200);
    expect(await start()).toBeNull();
    expect((await play(board, pageId)).prototype.startId).toBeNull();
    // Unless it is asked to, in the same change.
    expect(await change("home", { pageId, starts: true })).toBe(200);
    expect((await play(board, pageId)).prototype.startId).toBe(ids.get("home") as string);
  });

  it("is a copy's too, and read with its links by the public link", async () => {
    const { board, projectId, ids, screen, change, play } = await world();
    await screen("home", LINK("cart.html"));
    await screen("cart");
    await change("cart", { starts: true });
    const copy = await POST<Answer<BoardCopyDTO>>(
      app,
      `${board}/copies`,
      { projectId, name: "Copie" },
      withAuth({ headers: fresh() }),
    );
    expect(copy.status).toBe(201);
    const copied = await play(`/api/v1/boards/${copy.json.data.id}`);
    const pathOf = (id: string | null) => copied.screens.find((one) => one.id === id)?.path;
    expect(pathOf(copied.prototype.startId)).toBe("cart.html");
    expect(copied.prototype.links.map(({ from, to }) => [pathOf(from), pathOf(to)])).toEqual([
      ["home.html", "cart.html"],
    ]);
    const shared = await PUT<Answer<PublicLinkDTO>>(
      app,
      `${board}/public-link`,
      { enabled: true },
      withAuth({ headers: fresh() }),
    );
    clearTestUser();
    const seen = await GET<Answer<PublicBoardDTO>>(
      app,
      `/api/v1/public/board?token=${shared.json.data.token}`,
    );
    expect(seen.json.data.prototype).toEqual({
      startId: ids.get("cart") as string,
      links: [{ from: ids.get("home") as string, to: ids.get("cart") as string }],
      broken: [],
      states: [],
    });
  });
});

describe("PRO-23: a page's states", () => {
  it("are those its screens and their parts name, and a screen is served in the one its address asks", async () => {
    const { part, screen, play } = await world();
    await part("list", '<ul data-cb-when="base">a</ul><p data-cb-when="empty">b</p>');
    await screen("home", `${PART("list")}<p data-cb-when="error">c</p>`);
    await screen("cart");
    const { prototype, screens } = await play();
    const home = screens.find((one) => one.path === "home.html");
    expect(prototype.states).toEqual([{ id: home?.id as string, names: ["error", "empty"] }]);
    const served = async (asked: string) =>
      new TextDecoder().decode((await serveScreensFile(`${home?.url}${asked}`))?.body);
    expect(await served("")).toContain('data-cb-when~="base"');
    expect(await served("&when=empty")).toContain('data-cb-state="empty"');
    // The player's own layer, and never the board's.
    expect(await served("&play=1")).toContain('data-boardy="play"');
    expect(await served("")).not.toContain('data-boardy="play"');
  });
});
