import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { eq } from "drizzle-orm";
import {
  archiveEntries,
  boardNodes,
  boardPages,
  boardPublications,
  boards,
  projects,
} from "../../../src/db/schema";
import { expectFail } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db, whileLocked } from "../../helpers/db";
import { insertTestAgentLink, insertTestZone } from "../../helpers/factories";
import { DELETE, PATCH, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import { fillScreens, screenHtml, screenOn, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `boards` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });

/** An owner signed in, Pomelo, Maquettes app with two pages, a zone on the first. */
async function maquettes() {
  const { user, org } = await signInMember("owner");
  const organizationId = org.id;
  const [project] = await db
    .insert(projects)
    .values({ organizationId, name: "Pomelo", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  if (!project) throw new Error("no project");
  const [board] = await db
    .insert(boards)
    .values({ organizationId, projectId: project.id, name: "Maquettes app" })
    .returning({ id: boards.id });
  if (!board) throw new Error("no board");
  const [pageId = "", otherPageId = ""] = (
    await db
      .insert(boardPages)
      .values([
        { organizationId, boardId: board.id, name: "Page 1", position: 0 },
        { organizationId, boardId: board.id, name: "Page 2", position: 1 },
      ])
      .returning({ id: boardPages.id, position: boardPages.position })
  )
    .sort((a, b) => a.position - b.position)
    .map((page) => page.id);
  const zoneId = await insertTestZone(organizationId, pageId, { w: 100, h: 100 });
  return { user, org, projectId: project.id, boardId: board.id, pageId, otherPageId, zoneId };
}

/** The same board, its first page published. */
async function published() {
  const world = await maquettes();
  const [publication] = await db
    .insert(boardPublications)
    .values({
      organizationId: world.org.id,
      boardId: world.boardId,
      pageId: world.pageId,
      name: "Achat",
      token: "a-published-prototype-of-pomelo1",
      device: "auto",
    })
    .returning({ id: boardPublications.id });
  if (!publication) throw new Error("no publication");
  return { ...world, publicationId: publication.id };
}

const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });

export const BOARDS_CASES = {
  "POST /api/v1/projects/{id}/boards": {
    name: "two boards of one name made at once are two boards",
    run: async () => {
      const { projectId } = await maquettes();
      const path = `/api/v1/projects/${projectId}/boards`;
      const [first, second] = await Promise.all([
        POST(app, path, { name: "Site vitrine" }, withAuth()),
        POST(app, path, { name: "Site vitrine" }, withAuth()),
      ]);
      expect([first.status, second.status]).toEqual([201, 201]);
    },
  },
  "PATCH /api/v1/boards/{id}": {
    name: "a rename beside a rename that took the revision first answers 412",
    run: async () => {
      const { boardId } = await maquettes();
      const answer = await beside(
        (tx) => tx`update board set revision = revision + 1 where id = ${boardId}`,
        () =>
          PATCH(
            app,
            `/api/v1/boards/${boardId}`,
            { name: "Maquettes v2" },
            withAuth({ headers: { "if-match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
    },
  },
  "PUT /api/v1/boards/{id}/public-link": {
    name: "a link made beside another making it first answers that one's link, never a second",
    run: async () => {
      const { boardId } = await maquettes();
      const answer = await beside(
        (tx) =>
          tx`update board set public_token = 'the-link-another-made-first-0001' where id = ${boardId}`,
        () => PUT(app, `/api/v1/boards/${boardId}/public-link`, { enabled: true }, withAuth()),
      );
      expect(answer.status).toBe(200);
      expect(answer.json).toMatchObject({ data: { token: "the-link-another-made-first-0001" } });
    },
  },
  "POST /api/v1/boards/{id}/publications": {
    name: "a prototype published beside the deletion of its page answers 404",
    run: async () => {
      const { boardId, pageId } = await maquettes();
      const answer = await beside(
        async (tx) => {
          await tx`update board set revision = revision where id = ${boardId}`;
          await tx`update board_page set archived_at = now() where id = ${pageId}`;
        },
        () => POST(app, `/api/v1/boards/${boardId}/publications`, { name: "Achat", pageId }, key()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "PAGE_NOT_FOUND");
    },
  },
  "PATCH /api/v1/publications/{id}": {
    name: "a change beside a cut that came first answers 404",
    run: async () => {
      const { boardId, publicationId } = await published();
      const answer = await beside(
        async (tx) => {
          await tx`update board set revision = revision where id = ${boardId}`;
          await tx`delete from board_publication where id = ${publicationId}`;
        },
        () => PATCH(app, `/api/v1/publications/${publicationId}`, { name: "Parcours" }, withAuth()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "PUBLICATION_NOT_FOUND");
    },
  },
  "DELETE /api/v1/publications/{id}": {
    name: "a cut beside a cut that came first answers 404",
    run: async () => {
      const { boardId, publicationId } = await published();
      const answer = await beside(
        async (tx) => {
          await tx`update board set revision = revision where id = ${boardId}`;
          await tx`delete from board_publication where id = ${publicationId}`;
        },
        () => DELETE(app, `/api/v1/publications/${publicationId}`, removed),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "PUBLICATION_NOT_FOUND");
    },
  },
  "DELETE /api/v1/boards/{id}": {
    name: "a deletion beside a deletion that archived it first answers 404",
    run: async () => {
      const { boardId } = await maquettes();
      const answer = await beside(
        (tx) => tx`update board set archived_at = now() where id = ${boardId}`,
        () => DELETE(app, `/api/v1/boards/${boardId}`, removed),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "BOARD_NOT_FOUND");
    },
  },
  "POST /api/v1/boards/{id}/pages": {
    name: "a page added beside a page added first lands after it, each at its own place",
    run: async () => {
      const { boardId } = await maquettes();
      const answer = await beside(
        (tx) => tx`update board set revision = revision where id = ${boardId}`,
        () => POST(app, `/api/v1/boards/${boardId}/pages`, { name: "Fin", position: 9 }, key()),
      );
      expect(answer.status).toBe(201);
      expect((answer.json as { data: { position: number } }).data.position).toBe(2);
    },
  },
  "PATCH /api/v1/pages/{id}": {
    name: "a rename beside a change that took the page's revision first answers 412",
    run: async () => {
      const { pageId } = await maquettes();
      const answer = await beside(
        (tx) => tx`update board_page set revision = revision + 1 where id = ${pageId}`,
        () =>
          PATCH(
            app,
            `/api/v1/pages/${pageId}`,
            { name: "Accueil" },
            withAuth({ headers: { "if-match": '"1"' } }),
          ),
      );
      expect(answer.status).toBe(412);
    },
  },
  "DELETE /api/v1/pages/{id}": {
    name: "a deletion beside a deletion that archived it first answers 404",
    run: async () => {
      const { otherPageId } = await maquettes();
      const answer = await beside(
        (tx) => tx`update board_page set archived_at = now() where id = ${otherPageId}`,
        () => DELETE(app, `/api/v1/pages/${otherPageId}`, removed),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "PAGE_NOT_FOUND");
    },
  },
  "POST /api/v1/pages/{id}/changes": {
    name: "a batch beside a batch applied first is applied after it, never refused",
    run: async () => {
      const { pageId, zoneId } = await maquettes();
      const answer = await beside(
        (tx) => tx`update board_page set revision = revision + 1 where id = ${pageId}`,
        () =>
          POST(
            app,
            `/api/v1/pages/${pageId}/changes`,
            { changes: [{ op: "move", id: zoneId, x: 10, y: 10 }] },
            key(),
          ),
      );
      expect(answer.status).toBe(200);
      expect((answer.json as { data: { revision: number } }).data.revision).toBe(3);
    },
  },
  "POST /api/v1/pages/{id}/sent-things": {
    name: "a zone sent beside its deletion, which archived it first, answers 404 and nothing goes",
    run: async () => {
      const { pageId, otherPageId, zoneId } = await maquettes();
      const answer = await beside(
        (tx) => tx`with held as (select id from board_page where id = ${pageId} for update)
          update board_node set archived_at = now() where id = ${zoneId} and page_id in (select id from held)`,
        () =>
          POST(
            app,
            `/api/v1/pages/${pageId}/sent-things`,
            { toPageId: otherPageId, things: [{ id: zoneId }] },
            key(),
          ),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "NODE_NOT_FOUND");
    },
  },
  "DELETE /api/v1/nodes/{id}": {
    name: "a deletion beside a deletion that archived the zone first answers 404",
    run: async () => {
      const { zoneId } = await maquettes();
      const answer = await beside(
        (tx) => tx`update board_node set archived_at = now() where id = ${zoneId}`,
        () => DELETE(app, `/api/v1/nodes/${zoneId}`, removed),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "NODE_NOT_FOUND");
    },
  },
} satisfies Record<WriteRouteOf<"boards">, Case>;

type Changed = { data: { applied: number; skipped: { id: string; reason: string }[] } };

/** Maquettes app's zone, a screen in it, deleted by its owner: its entry waits. */
async function zoneDeleted() {
  startScreensStore();
  const world = await maquettes();
  const { org } = world;
  await screenOn(org.id, world.boardId, world.pageId, { parentNodeId: world.zoneId });
  expect((await DELETE(app, `/api/v1/nodes/${world.zoneId}`, removed)).status).toBe(204);
  const [entry] = await db
    .select()
    .from(archiveEntries)
    .where(eq(archiveEntries.subjectId, world.zoneId));
  return { ...world, entryId: entry?.id ?? "" };
}

const restoring = (pageId: string, zoneId: string) =>
  POST<Changed>(
    app,
    `/api/v1/pages/${pageId}/changes`,
    { changes: [{ op: "restore", id: zoneId }] },
    key(),
  );

const holdingBoard = (boardId: string) => (tx: Parameters<Parameters<typeof beside>[0]>[0]) =>
  tx`select id from board where id = ${boardId} for update`;

/**
 * The batch's `restore` beside the other writes that take its rows: each
 * pair waits on the board, then one
 * passes, never a deadlock.
 */
export const BOARDS_RESTORE_RACES: readonly Case[] = [
  {
    name: "a batch's restore beside the archives' restore of one entry: one restores, the other answers `gone`, no deadlock",
    run: async () => {
      const { boardId, pageId, zoneId, entryId } = await zoneDeleted();
      const [batch, route] = await whileLocked(
        holdingBoard(boardId),
        () =>
          [
            restoring(pageId, zoneId),
            POST(app, `/api/v1/archives/${entryId}/restore`, undefined, withAuth()),
          ] as const,
        { waiters: 2 },
      );
      expect(batch.status).toBe(200);
      const byBatch = batch.json.data.applied === 1;
      if (byBatch) {
        expect(route.status).toBe(404);
        expectFail(route.json, "ARCHIVE_ENTRY_NOT_FOUND");
      } else {
        expect(route.status).toBe(200);
        expect(batch.json.data.skipped).toEqual([{ id: zoneId, reason: "gone" }]);
      }
      expect(
        (await db.select().from(boardNodes).where(eq(boardNodes.id, zoneId)))[0]?.archivedAt,
      ).toBeNull();
      expect(await db.select().from(archiveEntries)).toEqual([]);
    },
  },
  {
    name: "a restore beside a screen's write at the last place: one passes, the other is refused, no deadlock",
    run: async () => {
      const { org, user, projectId, boardId, pageId, zoneId } = await zoneDeleted();
      // The zone's screen waits with it: the organization holds one place more.
      await fillScreens(org.id, boardId, pageId, SCREEN_LIMITS.boundScreens - 1, 0);
      const secret = (await insertTestAgentLink(user.id, org.id, { projects: [projectId] })).secret;
      const [batch, written] = await whileLocked(
        holdingBoard(boardId),
        () =>
          [
            restoring(pageId, zoneId),
            PUT(
              app,
              `/api/v1/boards/${boardId}/screens/last.html`,
              { html: screenHtml("Dernière") },
              withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
            ),
          ] as const,
        { waiters: 2 },
      );
      expect(batch.status).toBe(200);
      if (batch.json.data.applied === 1) {
        expect(written.status).toBe(403);
        expectFail(written.json, "ORGANIZATION_BOUNDS_REACHED");
      } else {
        expect(written.status).toBe(200);
        expect(batch.json.data.skipped).toEqual([{ id: zoneId, reason: "bounds" }]);
      }
    },
  },
];

/**
 * Two stale batches on one screen, both from the same read, in parallel: the page's lock orders them, the second reads the first's stamp.
 */
export const BOARDS_REVISION_RACES: readonly Case[] = [
  {
    name: "two batches moving one screen from the same read, in parallel: one applied, one `changed`, no deadlock",
    run: async () => {
      startScreensStore();
      const { org, boardId, pageId } = await maquettes();
      const screenId = await screenOn(org.id, boardId, pageId);
      const [page] = await db
        .select({ revision: boardPages.revision })
        .from(boardPages)
        .where(eq(boardPages.id, pageId));
      const base = page?.revision ?? 0;
      const moving = (x: number) =>
        POST<Changed>(
          app,
          `/api/v1/pages/${pageId}/changes`,
          { changes: [{ op: "moveScreen", id: screenId, x, y: 0, base }] },
          key(),
        );
      const [first, second] = await whileLocked(
        holdingBoard(boardId),
        () => [moving(100), moving(200)] as const,
        { waiters: 2 },
      );
      expect([first.status, second.status]).toEqual([200, 200]);
      const outcomes = [first, second].map((one) => one.json.data.applied).sort();
      expect(outcomes).toEqual([0, 1]);
      const setAside = first.json.data.applied === 0 ? first : second;
      expect(setAside.json.data.skipped as unknown[]).toEqual([
        { id: screenId, reason: "changed", facet: "place" },
      ]);
    },
  },
];
