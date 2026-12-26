import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type {
  BoardNodeDTO,
  PageChangesResultDTO,
  PageDTO,
  SentThingsDTO,
} from "@app/types/modules/boards/dto";
import type { SendThingsInput } from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { and, eq, sql } from "drizzle-orm";
import {
  archiveEntries,
  boardNodes,
  boardPages,
  boardPublications,
  boards,
  screens,
} from "../../../src/db/schema";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { countStatements, db, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { DELETE, GET, POST, withAgent, withAuth } from "../../helpers/request";
import { fillScreens, maquettesOf, screenOn, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** BRD-72: things of a page sent to another page of its board, with all they hold, or not at all. */
const app = createTestApp();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

type Answer<T> = ApiResponse<T> & { code?: string };
type Node = BoardNodeDTO;

const fresh = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });
const removed = () => withAuth({ headers: { "sec-fetch-site": "same-origin" } });
const words = (text: string) => ({ kind: "note", text });

/**
 * Page 1 holds the zone Anciennes versions at (1000, 500), in it the section Lot 1 and in that one
 * Accueil, a text in each, a screen in each, and an arrow from Accueil's text to a note left on the
 * page. A text nothing holds lies over the zone, another beside it.
 */
async function anciennes() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const id = () => crypto.randomUUID();
  const [zone, lot, home, inZone, inHome, over, beside, note, arrow] = Array.from(
    { length: 9 },
    id,
  );
  const nodes = { zone, lot, home, inZone, inHome, over, beside, note, arrow } as Record<
    "zone" | "lot" | "home" | "inZone" | "inHome" | "over" | "beside" | "note" | "arrow",
    string
  >;
  const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
  const answer = await POST<Answer<PageChangesResultDTO>>(
    app,
    `/api/v1/pages/${made.pageId}/changes`,
    {
      changes: [
        {
          op: "create",
          id: nodes.zone,
          kind: "zone",
          parentId: null,
          name: "Anciennes versions",
          ...box(1000, 500, 4000, 4000),
        },
        {
          op: "create",
          id: nodes.lot,
          kind: "section",
          parentId: nodes.zone,
          name: "Lot 1",
          color: "#ff7a45",
          ...box(1100, 600, 2000, 2000),
        },
        {
          op: "create",
          id: nodes.home,
          kind: "section",
          parentId: nodes.lot,
          name: "Accueil",
          ...box(1200, 700, 1000, 1000),
        },
        ...(
          [
            [nodes.inZone, nodes.zone, 1010, 4400],
            [nodes.inHome, nodes.home, 1210, 1600],
            [nodes.over, null, 4000, 600],
            [nodes.beside, null, 6000, 600],
            [nodes.note, null, 7000, 600],
          ] as const
        ).map(([node, parentId, x, y]) => ({
          op: "create",
          id: node,
          kind: "object",
          parentId,
          ...box(x, y, 100, 20),
          object: words("Une note"),
        })),
        {
          op: "create",
          id: nodes.arrow,
          kind: "object",
          parentId: nodes.home,
          ...box(1310, 1610, 5690, 1000),
          object: {
            kind: "arrow",
            points: [
              { x: 0, y: 0 },
              { x: 5690, y: -1000 },
            ],
            fromId: nodes.inHome,
            toId: nodes.note,
          },
        },
      ],
    },
    fresh(),
  );
  expect(answer.json.data).toMatchObject({ applied: 9, skipped: [] });
  const on = (parentNodeId: string | null, x: number, y: number) =>
    screenOn(org.id, made.boardId, made.pageId, { parentNodeId, x, y });
  const shown = {
    inZone: await on(nodes.zone, 3500, 1000),
    inHome: await on(nodes.home, 1300, 800),
    alone: await on(null, 9000, 0),
  };
  const read = async (pageId: string) =>
    (await GET<Answer<PageDTO>>(app, `/api/v1/pages/${pageId}`, withAuth())).json.data;
  const nodesOn = async (pageId: string) =>
    new Map((await read(pageId)).nodes.map((node) => [node.id, node]));
  const screensOn = async (pageId: string) =>
    new Map((await read(pageId)).screens.map((screen) => [screen.id, screen]));
  const send = (input: Partial<SendThingsInput>, from = made.pageId, as = fresh()) =>
    POST<Answer<SentThingsDTO>>(
      app,
      `/api/v1/pages/${from}/sent-things`,
      { toPageId: made.otherPageId, ...input },
      as,
    );
  /** A zone on the other page, at (50, 60). */
  const landing = async (kind: "zone" | "object" = "zone") => {
    const archive = id();
    const place = box(50, 60, 9000, 9000);
    await POST(
      app,
      `/api/v1/pages/${made.otherPageId}/changes`,
      {
        changes: [
          kind === "zone"
            ? { op: "create", id: archive, kind, parentId: null, name: "Archive", ...place }
            : { op: "create", id: archive, kind, parentId: null, object: words("Non"), ...place },
        ],
      },
      fresh(),
    );
    return archive;
  };
  return { user, org, ...made, nodes, shown, read, nodesOn, screensOn, send, landing };
}

/** What a node is but the page it is on: its place, its holder, its look. */
const still = (node: Node | undefined) => {
  const { revision: _, ...rest } = node ?? ({} as Node);
  return rest;
};

describe("BRD-72: a section sent to another page of its board", () => {
  it("goes with all it holds at any depth, each at its place, its name and its look kept", async () => {
    const { pageId, otherPageId, nodes, shown, nodesOn, screensOn, send } = await anciennes();
    const before = await nodesOn(pageId);
    const answer = await send({ things: [{ id: nodes.zone }], drawings: true });
    expect(answer.status).toBe(200);
    expect(answer.json.data).toMatchObject({ sections: 3, drawings: 4, screens: 2, started: null });

    const [left, landed] = [await nodesOn(pageId), await nodesOn(otherPageId)];
    expect([...left.keys()].sort()).toEqual([nodes.beside, nodes.note].sort());
    for (const id of [
      nodes.zone,
      nodes.lot,
      nodes.home,
      nodes.inZone,
      nodes.inHome,
      nodes.over,
      nodes.arrow,
    ])
      expect(still(landed.get(id))).toEqual(still(before.get(id)));
    expect([...(await screensOn(pageId)).keys()]).toEqual([shown.alone]);
    const there = await screensOn(otherPageId);
    expect(there.get(shown.inZone)).toMatchObject({ parentId: nodes.zone, x: 3500, y: 1000 });
    expect(there.get(shown.inHome)).toMatchObject({ parentId: nodes.home, x: 1300, y: 800 });
  });

  it("leaves the drawings nothing holds unless they are asked for", async () => {
    const { pageId, nodes, nodesOn, send } = await anciennes();
    const answer = await send({ things: [{ id: nodes.zone }] });
    expect(answer.json.data.drawings).toBe(3);
    expect((await nodesOn(pageId)).has(nodes.over)).toBe(true);
  });

  it("lands in a section there, at the place asked, a level deeper, what it holds by as much", async () => {
    const { otherPageId, nodes, shown, nodesOn, screensOn, send, landing } = await anciennes();
    const archive = await landing();
    const answer = await send({
      things: [{ id: nodes.zone, parentId: archive, x: 100, y: 200 }],
      drawings: true,
    });
    expect(answer.status).toBe(200);
    const there = await nodesOn(otherPageId);
    expect(there.get(nodes.zone)).toMatchObject({
      kind: "section",
      parentId: archive,
      depth: 1,
      x: 100,
      y: 200,
    });
    expect(there.get(nodes.home)).toMatchObject({
      parentId: nodes.lot,
      depth: 3,
      x: 300,
      y: 400,
      w: 1000,
    });
    expect(there.get(nodes.inHome)).toMatchObject({ depth: 0, x: 310, y: 1300 });
    expect(there.get(nodes.over)).toMatchObject({ parentId: null, x: 3100, y: 300 });
    expect((await screensOn(otherPageId)).get(shown.inHome)).toMatchObject({ x: 400, y: 500 });
  });

  it("a section taken out of its zone becomes a zone there, and one named with what holds it goes with it", async () => {
    const { pageId, otherPageId, nodes, shown, nodesOn, screensOn, send } = await anciennes();
    const answer = await send({
      things: [{ id: nodes.home, x: 0, y: 0 }, { id: nodes.lot }, { id: shown.inHome, x: 0, y: 0 }],
    });
    expect(answer.json.data).toMatchObject({ sections: 2, screens: 1 });
    const there = await nodesOn(otherPageId);
    expect(there.get(nodes.lot)).toMatchObject({ kind: "zone", parentId: null, depth: 0 });
    expect(there.get(nodes.home)).toMatchObject({ parentId: nodes.lot, depth: 1, x: 1200, y: 700 });
    expect((await screensOn(otherPageId)).get(shown.inHome)).toMatchObject({
      parentId: nodes.home,
      x: 1300,
    });
    expect((await nodesOn(pageId)).has(nodes.zone)).toBe(true);
  });

  it("goes back where it was, as it was, by the same operation", async () => {
    const { pageId, otherPageId, nodes, shown, read, send } = await anciennes();
    await db.update(screens).set({ starts: true }).where(eq(screens.id, shown.inHome));
    const before = await read(pageId);
    const things = [{ id: nodes.lot, x: 5, y: 5 }];
    const sent = (await send({ things, drawings: true })).json.data;
    expect(sent.started).toBe(shown.inHome);
    const lot = before.nodes.find((node) => node.id === nodes.lot);
    const back = await send(
      {
        toPageId: pageId,
        things: [{ id: nodes.lot, parentId: nodes.zone, x: lot?.x, y: lot?.y }],
        base: sent.landedRevision,
        starts: shown.inHome,
      },
      otherPageId,
    );
    expect(back.status).toBe(200);
    const after = await read(pageId);
    const byId = (page: PageDTO) => new Map(page.nodes.map((node) => [node.id, still(node)]));
    expect(byId(after)).toEqual(byId(before));
    const places = (page: PageDTO) =>
      new Map(page.screens.map(({ id, parentId, x, y }) => [id, { parentId, x, y }]));
    expect(places(after)).toEqual(places(before));
    const started = await db
      .select({ id: screens.id })
      .from(screens)
      .where(eq(screens.starts, true));
    expect(started).toEqual([{ id: shown.inHome }]);
  });

  it("is changed there at once by who read the page it landed on, however far the page it left had gone", async () => {
    const { pageId, otherPageId, nodes, shown, send } = await anciennes();
    await db.update(boardPages).set({ revision: 400 }).where(eq(boardPages.id, pageId));
    await db
      .update(boardNodes)
      .set({ placeChangedIn: 400, lookChangedIn: 400 })
      .where(eq(boardNodes.pageId, pageId));
    await db.update(screens).set({ placeChangedIn: 400 }).where(eq(screens.pageId, pageId));
    const { landedRevision: base } = (await send({ things: [{ id: nodes.zone }] })).json.data;
    const changed = await POST<Answer<PageChangesResultDTO>>(
      app,
      `/api/v1/pages/${otherPageId}/changes`,
      {
        changes: [
          { op: "move", id: nodes.home, x: 0, y: 0, base },
          { op: "rename", id: nodes.lot, name: "Lot premier", base },
          { op: "moveScreen", id: shown.inZone, x: 1, y: 1, base },
        ],
      },
      fresh(),
    );
    expect(changed.json.data).toMatchObject({ applied: 3, skipped: [] });
  });

  it("what waits in the archives goes with the section that held it, and comes back in it there", async () => {
    const { pageId, otherPageId, nodes, shown, nodesOn, screensOn, send } = await anciennes();
    const gone = [
      await DELETE(app, `/api/v1/screens/${shown.inZone}`, removed()),
      await DELETE(app, `/api/v1/nodes/${nodes.home}`, removed()),
    ];
    expect(gone.map(({ status }) => status)).toEqual([204, 204]);
    const sent = await send({ things: [{ id: nodes.zone, x: 0, y: 0 }] });
    expect(sent.json.data).toMatchObject({ sections: 2, drawings: 1, screens: 0 });

    const entries = await db.select().from(archiveEntries);
    expect(entries.map((entry) => entry.within.pageId)).toEqual([otherPageId, otherPageId]);
    for (const { id } of entries) {
      const back = await POST(app, `/api/v1/archives/${id}/restore`, {}, withAuth());
      expect(back.status).toBe(200);
    }
    expect((await nodesOn(otherPageId)).get(nodes.home)).toMatchObject({
      parentId: nodes.lot,
      x: 200,
      y: 200,
    });
    const there = await screensOn(otherPageId);
    expect(there.get(shown.inZone)).toMatchObject({ parentId: nodes.zone, x: 2500, y: 500 });
    expect(there.get(shown.inHome)).toMatchObject({ parentId: nodes.home, x: 300, y: 300 });
    expect((await nodesOn(pageId)).has(nodes.home)).toBe(false);
  });

  it("its published prototype shows it on its new page", async () => {
    const { boardId, pageId, otherPageId, nodes, send } = await anciennes();
    const published = await POST<Answer<{ id: string; token: string }>>(
      app,
      `/api/v1/boards/${boardId}/publications`,
      { name: "Accueil", pageId, sectionId: nodes.home },
      fresh(),
    );
    expect(published.status).toBe(201);
    await send({ things: [{ id: nodes.lot }] });
    const [row] = await db.select().from(boardPublications);
    expect(row?.pageId).toBe(otherPageId);
    const seen = await GET<Answer<{ screens: unknown[] }>>(
      app,
      `/api/v1/public/prototype?token=${published.json.data.token}`,
    );
    expect(seen.json.data.screens).toHaveLength(1);
  });

  it("a version restored after brings it back to its page, what was put in it since left on the other", async () => {
    const { org, boardId, pageId, otherPageId, nodes, nodesOn, screensOn, send } =
      await anciennes();
    const version = await POST<Answer<{ id: string }>>(
      app,
      `/api/v1/boards/${boardId}/versions`,
      { name: "Avant" },
      fresh(),
    );
    await send({ things: [{ id: nodes.zone }] });
    const later = crypto.randomUUID();
    await POST(
      app,
      `/api/v1/pages/${otherPageId}/changes`,
      {
        changes: [
          {
            op: "create",
            id: later,
            kind: "section",
            parentId: nodes.lot,
            name: "Plus tard",
            x: 1200,
            y: 2000,
            w: 100,
            h: 100,
          },
        ],
      },
      fresh(),
    );
    const screen = await screenOn(org.id, boardId, otherPageId, { parentNodeId: later });
    const archived = [
      await DELETE(app, `/api/v1/screens/${screen}`, removed()),
      await DELETE(app, `/api/v1/nodes/${later}`, removed()),
    ];
    expect(archived.map(({ status }) => status)).toEqual([204, 204]);
    const restored = await POST(
      app,
      `/api/v1/versions/${version.json.data.id}/restore`,
      undefined,
      fresh(),
    );
    expect(restored.status).toBe(200);
    expect((await nodesOn(pageId)).get(nodes.home)).toMatchObject({ parentId: nodes.lot });
    const [entry] = await db
      .select()
      .from(archiveEntries)
      .where(eq(archiveEntries.subjectId, later));
    expect((await POST(app, `/api/v1/archives/${entry?.id}/restore`, {}, withAuth())).status).toBe(
      200,
    );
    expect((await nodesOn(otherPageId)).get(later)).toMatchObject({ parentId: null, x: 1200 });
    expect((await screensOn(pageId)).size).toBe(3);
  });

  it("744 screens in forty sections go in one call, in a bounded number of statements", async () => {
    const { org, boardId, pageId, otherPageId, screensOn, send, landing } = await anciennes();
    const archive = await landing();
    const zones = Array.from({ length: 40 }, () => crypto.randomUUID());
    await db.insert(boardNodes).values(
      zones.map((id, index) => ({
        id,
        organizationId: org.id,
        pageId,
        kind: "zone" as const,
        depth: 0,
        name: `Lot ${index}`,
        x: index * 100,
        y: 0,
        w: 90,
        h: 90,
      })),
    );
    await fillScreens(org.id, boardId, pageId, 744, 1);
    await db.execute(sql`
      update screen set parent_node_id = (${sql.raw(`array[${zones.map((id) => `'${id}'::uuid`).join(",")}]`)})[1 + split_part(split_part(path, '-', 2), '.', 1)::int % 40]
      where title = 'filler' and page_id = ${pageId}`);
    let sent: Awaited<ReturnType<typeof send>> | undefined;
    const statements = await countStatements(async () => {
      sent = await send({ things: zones.map((id) => ({ id, parentId: archive })) });
    });
    expect(sent?.json.data).toMatchObject({ sections: 40, screens: 744 });
    expect(statements).toBeLessThan(60);
    expect((await screensOn(otherPageId)).size).toBe(744);
  });
});

describe("BRD-72: screens and drawings sent to another page", () => {
  it("a list of screens lands in the section asked, each at its place, its comments with it", async () => {
    const { boardId, otherPageId, shown, screensOn, send, landing } = await anciennes();
    const thread = await POST<Answer<{ id: string }>>(
      app,
      `/api/v1/screens/${shown.alone}/threads`,
      { x: 0.5, y: 0.5, body: "Plus grand" },
      fresh(),
    );
    expect(thread.status).toBe(201);
    const archive = await landing();
    const answer = await send({
      things: [shown.alone, shown.inHome].map((id) => ({ id, parentId: archive })),
    });
    expect(answer.json.data).toMatchObject({ sections: 0, drawings: 0, screens: 2 });
    const there = await screensOn(otherPageId);
    expect(there.get(shown.alone)).toMatchObject({ parentId: archive, x: 9000, y: 0 });
    expect(there.get(shown.inHome)).toMatchObject({ parentId: archive, x: 1300, y: 800 });
    const [kept] = (
      await GET<Answer<{ id: string; screen: { pageId: string } }[]>>(
        app,
        `/api/v1/boards/${boardId}/threads`,
        withAuth(),
      )
    ).json.data;
    expect(kept).toMatchObject({ id: thread.json.data.id, screen: { pageId: otherPageId } });
  });

  it("as many as a call takes go, each with its place and its section", async () => {
    const { org, boardId, pageId, otherPageId, screensOn, send, landing } = await anciennes();
    const most = BOARD_LIMITS.changesPerBatch;
    await fillScreens(org.id, boardId, pageId, most, 0);
    const parentId = await landing();
    const fillers = [...(await screensOn(pageId)).values()].filter(({ path }) =>
      path.startsWith("filler-"),
    );
    const things = fillers.map(({ id }, n) => ({ id, parentId, x: n * 1000.25, y: -123456.75 }));
    const answer = await send({ things });
    expect([answer.status, answer.json.data?.screens]).toEqual([200, most]);
    expect((await screensOn(otherPageId)).size).toBe(most);
  });

  it("a drawing leaves the section that held it", async () => {
    const { pageId, otherPageId, nodes, nodesOn, send } = await anciennes();
    await send({ things: [{ id: nodes.arrow, x: 0, y: 1000 }] });
    expect((await nodesOn(otherPageId)).get(nodes.arrow)).toMatchObject({
      parentId: null,
      x: 0,
      y: 1000,
      object: { fromId: nodes.inHome, toId: nodes.note },
    });
    expect((await nodesOn(pageId)).has(nodes.arrow)).toBe(false);
  });

  it("an agent's link that arranges sends them, one that does not is refused", async () => {
    const { user, org, projectId, shown, send, pageId } = await anciennes();
    const as = async (capabilities: ("arrange" | "write_screens")[]) => {
      const { secret } = await insertTestAgentLink(user.id, org.id, {
        projects: [projectId],
        capabilities,
      });
      return withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } });
    };
    const things = [{ id: shown.alone }];
    expect((await send({ things }, pageId, await as(["write_screens"]))).status).toBe(403);
    expect((await send({ things }, pageId, await as(["arrange"]))).status).toBe(200);
  });
});

describe("BRD-72: nothing goes when one of them cannot", () => {
  it("one gone, deeper than a page allows, in a drawing, in a section left behind, moved since: refused whole", async () => {
    const { pageId, otherPageId, nodes, shown, read, send, landing } = await anciennes();
    const archive = await landing();
    const drawing = await landing("object");
    const [four] = await db
      .insert(boardNodes)
      .values({
        organizationId: (await db.select().from(boards))[0]?.organizationId as string,
        pageId: otherPageId,
        kind: "section",
        parentId: archive,
        depth: 3,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
      })
      .returning({ id: boardNodes.id });
    const { revision } = await read(pageId);
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      { changes: [{ op: "move", id: nodes.zone, x: 1001, y: 500 }] },
      fresh(),
    );
    const state = async () => [await read(pageId), await read(otherPageId)];
    const before = await state();
    const zone = { id: nodes.zone };
    const cases: [Partial<SendThingsInput>, number, string][] = [
      [{ things: [zone, { id: crypto.randomUUID() }] }, 404, "NODE_NOT_FOUND"],
      [{ things: [{ ...zone, parentId: four?.id }] }, 400, "SECTION_TOO_DEEP"],
      [{ things: [{ ...zone, parentId: drawing }] }, 400, "NODE_PARENT_INVALID"],
      [{ things: [{ id: shown.alone, parentId: nodes.lot }] }, 400, "NODE_PARENT_ON_OTHER_PAGE"],
      [{ things: [{ id: shown.alone }, zone], base: revision }, 409, "THINGS_CHANGED"],
      [{ things: [zone], starts: shown.alone }, 404, "NODE_NOT_FOUND"],
      [{ things: [zone], toPageId: pageId }, 404, "PAGE_NOT_FOUND"],
      [{ things: [zone], toPageId: crypto.randomUUID() }, 404, "PAGE_NOT_FOUND"],
    ];
    for (const [input, status, code] of cases) {
      const answer = await send(input);
      expect([answer.status, answer.json.code]).toEqual([status, code]);
    }
    expect(await state()).toEqual(before);
  });

  it("another board's page, and a page that would hold too many: refused whole", async () => {
    const { org, projectId, otherPageId, nodes, nodesOn, pageId, send } = await anciennes();
    const [board] = await db
      .insert(boards)
      .values({ organizationId: org.id, projectId, name: "Un autre" })
      .returning({ id: boards.id });
    const [elsewhere] = await db
      .insert(boardPages)
      .values({ organizationId: org.id, boardId: board?.id as string, name: "Là", position: 0 })
      .returning({ id: boardPages.id });
    const things = [{ id: nodes.zone }];
    const away = await send({ things, toPageId: elsewhere?.id });
    expect([away.status, away.json.code]).toEqual([404, "PAGE_NOT_FOUND"]);

    await db.execute(sql`
      insert into board_node (organization_id, page_id, kind, depth, name, x, y, w, h)
      select ${org.id}, ${otherPageId}, 'zone', 0, 'Plein', 0, 0, 1, 1
      from generate_series(1, ${BOARD_LIMITS.nodesPerPage - 5})`);
    const full = await send({ things });
    expect([full.status, full.json.code]).toEqual([403, "PAGE_FULL"]);
    expect((await nodesOn(pageId)).has(nodes.zone)).toBe(true);
    const [kept] = await db
      .select()
      .from(boardNodes)
      .where(and(eq(boardNodes.id, nodes.lot), eq(boardNodes.pageId, pageId)));
    expect(kept).toBeDefined();
    // Five more fit, and what goes is counted with all it holds.
    expect((await send({ things: [{ id: nodes.lot }] })).status).toBe(200);
  });
});
