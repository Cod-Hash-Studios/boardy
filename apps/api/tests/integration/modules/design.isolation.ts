import type { DeliveryDTO } from "@app/types/modules/design/dto";
import {
  boards,
  designChanges,
  designOrigins,
  screenParts,
  screens,
  variablesSheets,
} from "../../../src/db/schema";
import { clearTestUser, setTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { INK_LINE, shopOn } from "../../helpers/design";
import { createTestSession, type TestOrganization, type TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { GET, keyed, POST, withAuth, withKey } from "../../helpers/request";
import { maquettesOf, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface DesignWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  boardId: string;
  /** Tokens put in the shop's files already, by the same link. */
  changeId: string;
  /** One of its screens. */
  path: string;
  /** Another board of its project, bare. */
  bareId: string;
}

/** The files as they stand, and what was changed in them. */
const shas = async () =>
  (await db.select({ path: screens.path, sha256: screens.fileSha256 }).from(screens)).sort(
    (a, b) => (a.path < b.path ? -1 : 1),
  );
const parts = () => db.select({ sha256: screenParts.fileSha256 }).from(screenParts);
const sheets = () => db.select({ sha256: variablesSheets.fileSha256 }).from(variablesSheets);
const undone = async () => ({
  shas: await shas(),
  undone: (await db.select({ at: designChanges.undoneAt }).from(designChanges)).map(
    (row) => row.at !== null,
  ),
});

/** A's Maquettes app with the shop's screens, which a link of Alice's wrote. */
export const designIsolation: IsolationSuite<DesignWorld> = {
  module: "design",
  async reset() {
    await resetDb();
    clearTestUser();
    startScreensStore();
  },
  async arrange() {
    const world = await twoOrganizations();
    const { boardId, projectId } = await maquettesOf(world.orgA.id);
    const link = await shopOn(app, world.alice.id, world.orgA.id, { boardId, projectId });
    const { json } = await POST<{ data: { id: string } }>(
      app,
      `/api/v1/boards/${boardId}/design-changes`,
      { lines: [{ ...INK_LINE, token: "--night", value: "#d9480f", from: ["#5f3dc4"] }] },
      keyed(link),
    );
    // Delivered by Alice: what changed since is then hers to read alone.
    const session = createTestSession(world.alice.id, { activeOrganizationId: world.orgA.id });
    await setTestUser(world.alice, session);
    const since = await GET<{ data: DeliveryDTO }>(
      app,
      `/api/v1/boards/${boardId}/delivery`,
      withAuth(),
    );
    const { state, screens: all } = since.json.data;
    await POST(app, `/api/v1/boards/${boardId}/deliveries`, { state }, withKey());
    clearTestUser();
    const [bare] = await db
      .insert(boards)
      .values({ organizationId: world.orgA.id, projectId, name: "Refonte" })
      .returning({ id: boards.id });
    const path = all[0]?.path ?? "";
    return { ...world, boardId, changeId: json.data.id, path, bareId: bare?.id ?? "" };
  },
  cases: [
    {
      operation: "GET /api/v1/boards/{id}/design-survey",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/design-survey`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/design-tokens",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/design-tokens`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/design-tokens/files",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/design-tokens/files`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/design-tokens/changes",
      async send(world, sender) {
        const [sheet] = await sheets();
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/design-tokens/changes`,
          { sha256: sheet?.sha256, theme: null, values: { "--night": "#000000" } },
          withKey(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: sheets,
      audits: "variables.written",
    },
    {
      operation: "POST /api/v1/boards/{id}/design-tokens/imports",
      async send(world, sender) {
        const [sheet] = await sheets();
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/design-tokens/imports`,
          { text: ":root{--night:#000000}", sha256: sheet?.sha256 },
          withKey(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: sheets,
      audits: "variables.written",
    },
    {
      operation: "POST /api/v1/boards/{id}/design-kits",
      async send(world, sender) {
        await signInSender(world, sender);
        const at = `/api/v1/boards/${world.boardId}/design-kits`;
        return POST(app, at, { kit: "plain", locale: "en" }, withKey());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async () => [await shas(), await parts(), await sheets()],
      audits: "variables.written",
    },
    {
      operation: "GET /api/v1/boards/{id}/design-library",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/design-library`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/design-library",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.bareId}/design-library`,
          { from: world.boardId, components: [{ name: "nav" }] },
          withKey(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: async () => [await parts(), await db.$count(designOrigins)],
      audits: "part.written",
    },
    {
      operation: "GET /api/v1/boards/{id}/design-preview",
      async send(world, sender) {
        await signInSender(world, sender);
        const at = `/api/v1/boards/${world.boardId}/design-preview?file=${world.path}`;
        return GET(app, at, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/design-code",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/design-code?file=home.html`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/delivery-changes",
      async send(world, sender) {
        await signInSender(world, sender);
        const at = `/api/v1/boards/${world.boardId}/delivery-changes?file=${world.path}`;
        return GET(app, at, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/delivery",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/delivery`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/components",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/components`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "GET /api/v1/boards/{id}/components/{name}",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/components/nav`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/components/{name}/changes",
      async send(world, sender) {
        const [nav] = await parts();
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/components/nav/changes`,
          { where: "original", sha256: nav?.sha256, html: "<nav>Autre</nav>" },
          withKey(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: parts,
      audits: "part.written",
    },
    {
      operation: "GET /api/v1/boards/{id}/design-check",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, `/api/v1/boards/${world.boardId}/design-check?files=home.html`, withAuth());
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
    },
    {
      operation: "POST /api/v1/boards/{id}/design-changes",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(
          app,
          `/api/v1/boards/${world.boardId}/design-changes`,
          { lines: [INK_LINE] },
          withKey(),
        );
      },
      expect: { refuses: { status: 404, code: "BOARD_NOT_FOUND" } },
      state: shas,
      audits: "part.written",
    },
    {
      operation: "POST /api/v1/design-changes/{id}/undo",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(app, `/api/v1/design-changes/${world.changeId}/undo`, undefined, withKey());
      },
      expect: { refuses: { status: 404, code: "NOT_FOUND" } },
      state: undone,
      audits: "screen.written",
    },
  ],
};
