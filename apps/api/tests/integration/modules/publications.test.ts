import { afterEach, beforeEach, describe, expect, it, setSystemTime } from "bun:test";
import type { ApiResponse } from "@app/types";
import type {
  BoardPlayDTO,
  PublicationDTO,
  PublicPrototypeDTO,
} from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { and, eq } from "drizzle-orm";
import { archiveEntries, boardNodes, boardPublications, screens } from "../../../src/db/schema";
import { PUBLISHED_MS, serveScreensFile } from "../../../src/modules/screens/origin";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestUser,
} from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { DELETE, GET, PATCH, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import { maquettesOf, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** A board's published prototypes: made, changed and cut (BRD-70), played by who holds one (BRD-71). */
const app = createTestApp();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

afterEach(() => {
  setSystemTime();
});

type Answer<T> = ApiResponse<T> & { code?: string };

const PUBLIC = "/api/v1/public/prototype";
const fresh = () => ({ "idempotency-key": crypto.randomUUID() });
const removed = () => withAuth({ headers: { "sec-fetch-site": "same-origin" } });
const LINK = (path: string) => `<a href="${path}">Ouvrir</a>`;

/**
 * Two sections of one zone, "Achat" (home, then cart) and "Compte" (account), and a screen on the
 * page itself (help). Home leads to cart and to account.
 */
async function world() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
  const board = `/api/v1/boards/${made.boardId}`;
  const asOwner = () =>
    setTestUser(user, createTestSession(user.id, { activeOrganizationId: org.id }));

  const node = async (
    name: string,
    kind: "zone" | "section",
    parentId: string | null,
    x: number,
  ) => {
    const [row] = await db
      .insert(boardNodes)
      .values({
        organizationId: org.id,
        pageId: made.pageId,
        kind,
        name,
        parentId,
        depth: parentId ? 1 : 0,
        x,
        y: 0,
        w: 2000,
        h: 2000,
      })
      .returning({ id: boardNodes.id });
    if (!row) throw new Error("no node");
    return row.id;
  };
  const zone = await node("Boutique", "zone", null, 0);
  const shop = await node("Achat", "section", zone, 0);
  const profile = await node("Compte", "section", zone, 3000);

  const screen = async (name: string, parentNodeId: string | null, x: number, body = "") => {
    const answer = await PUT<Answer<{ id: string }>>(
      app,
      `${board}/screens/${name}.html`,
      { html: screenHtml(name, body) },
      withAgent(link.secret, { headers: fresh() }),
    );
    expect(answer.status).toBe(200);
    const { id } = answer.json.data;
    await db.update(screens).set({ parentNodeId, x, y: 0 }).where(eq(screens.id, id));
    return id;
  };
  const home = await screen("home", shop, 0, `${LINK("cart.html")}${LINK("account.html")}`);
  const cart = await screen("cart", shop, 500);
  const account = await screen("account", profile, 0);
  const help = await screen("help", null, 5000);

  return {
    ...made,
    org,
    board,
    asOwner,
    zone,
    shop,
    profile,
    home,
    cart,
    account,
    help,
    publish: (input: object = {}) =>
      POST<Answer<PublicationDTO>>(
        app,
        `${board}/publications`,
        { name: "Achat", pageId: made.pageId, ...input },
        withAuth({ headers: fresh() }),
      ),
    list: async () =>
      (await GET<Answer<PublicationDTO[]>>(app, `${board}/publications`, withAuth())).json.data,
    restore: async (kind: "zone" | "page" | "board" | "project", subjectId: string) => {
      const [entry] = await db
        .select()
        .from(archiveEntries)
        .where(and(eq(archiveEntries.kind, kind), eq(archiveEntries.subjectId, subjectId)));
      const answer = await POST(app, `/api/v1/archives/${entry?.id}/restore`, {}, withAuth());
      expect(answer.status).toBe(200);
    },
  };
}

/** Read as a visitor: no session, no organization named. */
const read = (token: string) => GET<Answer<PublicPrototypeDTO>>(app, `${PUBLIC}?token=${token}`);

describe("BRD-70: a board's published prototypes", () => {
  it("are published, listed with what each shows, renamed, and each act is audited", async () => {
    const { publish, list, pageId, shop, cart } = await world();
    expect(await list()).toEqual([]);
    const whole = await publish({ name: "Toute l'app" });
    expect(whole.status).toBe(201);
    const part = await publish({ sectionId: shop, device: "phone" });
    expect(part.json.data).toMatchObject({
      name: "Achat",
      pageId,
      pageName: "Page 1",
      sectionId: shop,
      sectionName: "Achat",
      startScreenId: null,
      device: "phone",
      open: true,
    });
    expect(part.json.data.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(part.json.data.token).not.toBe(whole.json.data.token);
    expect((await list()).map((one) => one.name).sort()).toEqual(["Achat", "Toute l'app"]);

    const changed = await PATCH<Answer<PublicationDTO>>(
      app,
      `/api/v1/publications/${part.json.data.id}`,
      { name: "Parcours d'achat", startScreenId: cart, device: "desktop" },
      withAuth(),
    );
    expect(changed.json.data).toMatchObject({
      name: "Parcours d'achat",
      startScreenId: cart,
      device: "desktop",
      token: part.json.data.token,
      sectionId: shop,
    });
    expect(
      (await PATCH(app, `/api/v1/publications/${part.json.data.id}`, {}, withAuth())).status,
    ).toBe(400);
    expect((await DELETE(app, `/api/v1/publications/${part.json.data.id}`, removed())).status).toBe(
      204,
    );
    expect((await list()).map((one) => one.name)).toEqual(["Toute l'app"]);

    const log = await GET<Answer<{ action: string }[]>>(app, "/api/v1/audit", withAuth());
    const actions = log.json.data.map((entry) => entry.action);
    for (const action of ["published", "changed", "cut"])
      expect(actions).toContain(`board.prototype_${action}`);
  });

  it("are made by who may share the board alone", async () => {
    const { publish, org, board } = await world();
    const made = await publish();
    const viewer = await insertTestUser();
    await addTestMember(org.id, viewer.id, "viewer");
    await setTestUser(viewer, createTestSession(viewer.id, { activeOrganizationId: org.id }));
    expect((await publish()).status).toBe(403);
    expect((await GET(app, `${board}/publications`, withAuth())).status).toBe(403);
    expect((await DELETE(app, `/api/v1/publications/${made.json.data.id}`, removed())).status).toBe(
      403,
    );
    expect((await read(made.json.data.token)).status).toBe(200);
  });

  it("show a page of this board, and a section of that page", async () => {
    const { publish, otherPageId, shop } = await world();
    const elsewhere = await publish({ pageId: crypto.randomUUID() });
    expect([elsewhere.status, elsewhere.json.code]).toEqual([404, "PAGE_NOT_FOUND"]);
    const mixed = await publish({ pageId: otherPageId, sectionId: shop });
    expect([mixed.status, mixed.json.code]).toEqual([404, "NODE_NOT_FOUND"]);
  });

  it("are at most as many as a board may hold", async () => {
    const { publish, org, boardId, pageId } = await world();
    await db.insert(boardPublications).values(
      Array.from({ length: BOARD_LIMITS.publications - 1 }, (_, n) => ({
        organizationId: org.id,
        boardId,
        pageId,
        name: `Maquette ${n}`,
        token: `published-${n}`.padEnd(32, "x"),
        device: "auto" as const,
      })),
    );
    expect((await publish()).status).toBe(201);
    const refused = await publish();
    expect([refused.status, refused.json.code]).toEqual([403, "PUBLICATION_LIMIT_REACHED"]);
  });
});

describe("BRD-71: a published prototype's address", () => {
  it("plays the whole page, its paths in order, signed out, and names nothing of the board", async () => {
    const { publish, home, cart, account, help, org, projectId, boardId, pageId } = await world();
    const { token } = (await publish({ name: "Toute l'app" })).json.data;
    clearTestUser();
    const seen = await read(token);
    expect(seen.status).toBe(200);
    expect(Object.keys(seen.json.data).sort()).toEqual([
      "device",
      "flows",
      "name",
      "prototype",
      "screens",
    ]);
    expect(seen.json.data.name).toBe("Toute l'app");
    expect(seen.json.data.screens.map((one) => one.id).sort()).toEqual(
      [home, cart, account, help].sort(),
    );
    expect(seen.json.data.flows).toMatchObject([
      { id: null, name: "", within: null, screens: [help] },
      { name: "Achat", within: "Boutique", screens: [home, cart] },
      { name: "Compte", within: "Boutique", screens: [account] },
    ]);
    const said = JSON.stringify(seen.json);
    const around = [org.id, projectId, boardId, pageId];
    for (const kept of ["Maquettes app", "Pomelo", "Page 1", ...around])
      expect(said).not.toContain(kept);
  });

  it("limited to a section, shows its screens and their links alone, and falls back to the usual start", async () => {
    const { publish, asOwner, shop, home, cart, account } = await world();
    const made = (await publish({ sectionId: shop, startScreenId: cart })).json.data;
    clearTestUser();
    const { data } = (await read(made.token)).json;
    expect(data.screens.map((one) => one.id)).toEqual([home, cart]);
    expect(data.prototype).toMatchObject({
      startId: cart,
      links: [{ from: home, to: cart }],
      broken: [],
      states: [],
    });
    // What holds the section is not said: the reader was given the section.
    expect(data.flows).toMatchObject([{ id: shop, name: "Achat", within: null }]);
    expect(JSON.stringify(data)).not.toContain(account);

    await asOwner();
    await PATCH(app, `/api/v1/publications/${made.id}`, { startScreenId: account }, withAuth());
    expect((await read(made.token)).json.data.prototype.startId).toBeNull();
  });

  it("cut, opens nothing ever again; another one stays", async () => {
    const { publish } = await world();
    const [first, second] = [(await publish()).json.data, (await publish()).json.data];
    expect((await read(first.token)).status).toBe(200);
    expect((await DELETE(app, `/api/v1/publications/${first.id}`, removed())).status).toBe(204);
    const gone = await read(first.token);
    const never = await read("x".repeat(32));
    expect([gone.status, gone.json.code]).toEqual([404, "PUBLICATION_NOT_FOUND"]);
    expect([never.status, never.json.code]).toEqual([gone.status, gone.json.code]);
    expect((await read(second.token)).status).toBe(200);
  });

  it("serves the files of its own screens alone, and none of them once cut", async () => {
    const { publish, asOwner, shop, home, account, help, board } = await world();
    const made = (await publish({ sectionId: shop })).json.data;
    clearTestUser();
    const { data } = (await read(made.token)).json;
    const url = data.screens.find((screen) => screen.id === home)?.url ?? "";
    expect((await serveScreensFile(url))?.status).toBe(200);
    expect((await serveScreensFile(`${url}&play=1`))?.status).toBe(200);
    const beside = (path: string) => serveScreensFile(new URL(path, url).toString());
    expect((await beside("variables.css"))?.status).toBe(200);
    // The other section's screen and the page's own, by their file, their image and a proposal.
    for (const path of [
      "account.html",
      "help.html",
      "parts/nav.html",
      `images/${account}/small.webp`,
      `clips/${help}.webm`,
      "preview.png",
      `sheets/${made.pageId}.webp`,
      `sections/${shop}.png`,
      `home.html?p=${crypto.randomUUID()}`,
    ])
      expect([path, await beside(path)]).toEqual([path, null]);
    // The board's own player signs the whole board, as before.
    await asOwner();
    const played = await GET<Answer<BoardPlayDTO>>(app, `${board}/play`, withAuth());
    const whole = played.json.data.screens.find((screen) => screen.id === home)?.url ?? "";
    expect((await serveScreensFile(new URL("account.html", whole).toString()))?.status).toBe(200);

    expect((await DELETE(app, `/api/v1/publications/${made.id}`, removed())).status).toBe(204);
    setSystemTime(new Date(Date.now() + PUBLISHED_MS + 1000));
    expect(await serveScreensFile(url)).toBeNull();
  });

  it("opens nothing while what it shows is in the archives, and opens again once restored", async () => {
    const { publish, list, restore, zone, shop, pageId, boardId, projectId } = await world();
    const { token } = (await publish({ sectionId: shop })).json.data;
    for (const [kind, path, id] of [
      ["zone", "nodes", zone],
      ["page", "pages", pageId],
      ["board", "boards", boardId],
      ["project", "projects", projectId],
    ] as const) {
      expect((await DELETE(app, `/api/v1/${path}/${id}`, removed())).status).toBe(204);
      const closed = await read(token);
      expect([kind, closed.status, closed.json.code]).toEqual([kind, 404, "PUBLICATION_NOT_FOUND"]);
      if (kind === "zone" || kind === "page") expect((await list())[0]?.open).toBe(false);
      await restore(kind, id);
      expect([kind, (await read(token)).status]).toEqual([kind, 200]);
    }
  });

  it("is read within the bound of every public address, and still from another", async () => {
    const { publish } = await world();
    const { token } = (await publish()).json.data;
    clearTestUser();
    const from = (address: string) =>
      GET(app, `${PUBLIC}?token=${token}`, { headers: { "x-forwarded-for": address } });
    for (let sent = 0; sent < 120; sent++) expect((await from("203.0.113.9")).status).toBe(200);
    expect((await from("203.0.113.9")).status).toBe(429);
    expect((await from("198.51.100.7")).status).toBe(200);
  });
});

it("PRO-22: a board's player reads the same paths", async () => {
  const { board, home, cart, account, help, shop, profile } = await world();
  const played = await GET<Answer<BoardPlayDTO>>(app, `${board}/play`, withAuth());
  expect(played.json.data.flows).toEqual([
    { id: null, name: "", within: null, screens: [help] },
    { id: shop, name: "Achat", within: "Boutique", screens: [home, cart] },
    { id: profile, name: "Compte", within: "Boutique", screens: [account] },
  ]);
});
