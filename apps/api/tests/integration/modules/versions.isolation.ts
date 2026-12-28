import { count, eq } from "drizzle-orm";
import { boardNodes, boardVersions, screens } from "../../../src/db/schema";
import { stateOf } from "../../../src/modules/versions";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import type { TestOrganization, TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { GET, POST, withAuth } from "../../helpers/request";
import { maquettesOf, screenOn, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface VersionsWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  boardId: string;
  pageId: string;
  versionId: string;
}

const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });

const versionsOf = async (world: VersionsWorld) =>
  (
    await db
      .select({ n: count() })
      .from(boardVersions)
      .where(eq(boardVersions.boardId, world.boardId))
  )[0]?.n;

/** A's Maquettes app with a screen, and a version of it that holds a zone the board has since lost. */
export const versionsIsolation: IsolationSuite<VersionsWorld> = {
  module: "versions",
  async reset() {
    await resetDb();
    clearTestUser();
    startScreensStore();
  },
  async arrange() {
    const world = await twoOrganizations();
    const organizationId = world.orgA.id;
    const { boardId, pageId } = await maquettesOf(organizationId);
    await screenOn(organizationId, boardId, pageId);
    const zone = crypto.randomUUID();
    const [version] = await db
      .insert(boardVersions)
      .values({
        organizationId,
        boardId,
        kind: "named",
        name: "Avant",
        madeByUserId: world.alice.id,
        snapshot: {
          pages: [{ id: pageId, name: "Page 1", position: 0 }],
          nodes: [
            {
              id: zone,
              pageId,
              kind: "zone",
              parentId: null,
              depth: 0,
              name: "Onboarding",
              x: 0,
              y: 0,
              w: 900,
              h: 900,
              object: null,
              color: null,
            },
          ],
          screens: [],
        },
      })
      .returning({ id: boardVersions.id });
    if (!version) throw new Error("no version");
    return { ...world, boardId, pageId, versionId: version.id };
  },
  cases: [
    {
      operation: "GET /api/v1/boards/{id}/versions",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/versions`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/versions/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/versions/${world.versionId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "VERSION_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/versions/{id}/play",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/versions/${world.versionId}/play`, withAuth());
      },
      expect: { refuses: { status: 404, code: "VERSION_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/screens/{id}/versions",
      async send(world, sender) {
        const [row] = await db.select().from(screens).where(eq(screens.boardId, world.boardId));
        await signInSender(world, sender);
        return GET(app, `/api/v1/screens/${row?.id}/versions`, withAuth());
      },
      expect: { refuses: { status: 404, code: "SCREEN_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/versions",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(app, `/api/v1/boards/${world.boardId}/versions`, { name: "Validé" }, key());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: versionsOf,
      audits: "version.named",
    },
    {
      operation: "POST /api/v1/boards/{id}/deliveries",
      async send(world, sender) {
        const [row] = await db.select().from(screens).where(eq(screens.boardId, world.boardId));
        const state = stateOf(row ? [row] : [], new Map(), null);
        await signInSender(world, sender);
        return POST(app, `/api/v1/boards/${world.boardId}/deliveries`, { state }, key());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: versionsOf,
      audits: "version.delivered",
    },
    {
      operation: "POST /api/v1/versions/{id}/restore",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(app, `/api/v1/versions/${world.versionId}/restore`, undefined, key());
      },
      expect: { refuses: { status: 404, code: "VERSION_NOT_FOUND" } },
      // The zone the version holds is back on the page once restored.
      state: async (world) =>
        (
          await db
            .select({ n: count() })
            .from(boardNodes)
            .where(eq(boardNodes.pageId, world.pageId))
        )[0]?.n,
      audits: "version.restored",
    },
  ],
};
