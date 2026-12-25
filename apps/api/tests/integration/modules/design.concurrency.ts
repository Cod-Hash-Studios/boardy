import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import type { DesignChangeResultDTO } from "@app/types/modules/design/dto";
import { and, eq } from "drizzle-orm";
import {
  boards,
  designChanges,
  designOrigins,
  screenParts,
  screens,
  variablesSheets,
} from "../../../src/db/schema";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { INK_LINE, shopOn } from "../../helpers/design";
import { keyed, POST, withKey } from "../../helpers/request";
import { maquettesOf, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `design` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** The shop on an owner's board, and the change of its near blacks ready to send. */
async function shop() {
  const { user, org } = await signInMember("owner");
  startScreensStore();
  const world = await maquettesOf(org.id);
  const link = await shopOn(app, user.id, org.id, world);
  const change = () =>
    POST(app, `/api/v1/boards/${world.boardId}/design-changes`, { lines: [INK_LINE] }, keyed(link));
  return { link, change, ...world, organizationId: org.id };
}

const OTHER = "0".repeat(64);
const shas = async () =>
  (await db.select({ path: screens.path, sha256: screens.fileSha256 }).from(screens)).sort(
    (a, b) => (a.path < b.path ? -1 : 1),
  );

export const DESIGN_CASES = {
  "POST /api/v1/boards/{id}/design-changes": {
    name: "a change beside another's write of one of its files is refused whole, 412, that write kept",
    run: async () => {
      const { change } = await shop();
      const before = await shas();
      const answer = await beside(
        (tx) => tx`update screen set file_sha256 = ${OTHER} where path = 'home.html'`,
        change,
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await shas()).toEqual(
        before.map((row) => (row.path === "home.html" ? { ...row, sha256: OTHER } : row)),
      );
      expect(await db.$count(designChanges)).toBe(0);
      expect(await db.$count(variablesSheets)).toBe(0);
    },
  },
  "POST /api/v1/boards/{id}/components/{name}/changes": {
    name: "a component changed beside another's write of its file is refused, 412, that write kept",
    run: async () => {
      const { link, boardId } = await shop();
      const part = async () => (await db.select().from(screenParts))[0]?.fileSha256;
      const sha256 = await part();
      const answer = await beside(
        (tx) => tx`update screen_part set file_sha256 = ${OTHER}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/components/nav/changes`,
            { where: "original", sha256, html: "<nav>Autre</nav>" },
            keyed(link),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await part()).toBe(OTHER);
      expect(await db.$count(designChanges)).toBe(0);
    },
  },
  "POST /api/v1/boards/{id}/design-tokens/changes": {
    name: "tokens changed beside another's write of the sheet are refused, 412, that write kept",
    run: async () => {
      const { link, change, boardId } = await shop();
      await change();
      const sheet = async () => (await db.select().from(variablesSheets))[0]?.fileSha256;
      const sha256 = await sheet();
      const answer = await beside(
        (tx) => tx`update variables_sheet set file_sha256 = ${OTHER}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/design-tokens/changes`,
            { sha256, theme: null, values: { "--ink": "#000000" } },
            keyed(link),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await sheet()).toBe(OTHER);
      expect(await db.$count(designChanges)).toBe(1);
    },
  },
  "POST /api/v1/boards/{id}/design-tokens/imports": {
    name: "tokens imported beside another's write of the sheet are refused, 412, that write kept",
    run: async () => {
      const { link, change, boardId } = await shop();
      await change();
      const sheet = async () => (await db.select().from(variablesSheets))[0]?.fileSha256;
      const sha256 = await sheet();
      const answer = await beside(
        (tx) => tx`update variables_sheet set file_sha256 = ${OTHER}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/design-tokens/imports`,
            { sha256, text: ":root{--ink:#000000;--new:1px}" },
            keyed(link),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await sheet()).toBe(OTHER);
      expect(await db.$count(designChanges)).toBe(1);
    },
  },
  "POST /api/v1/boards/{id}/design-kits": {
    name: "a kit beside another's write of the sheet is refused whole, 412, that write kept",
    run: async () => {
      const { change, boardId } = await shop();
      await change();
      const sheet = async () => (await db.select().from(variablesSheets))[0]?.fileSha256;
      const before = await shas();
      const parts = await db.$count(screenParts);
      const answer = await beside(
        (tx) => tx`update variables_sheet set file_sha256 = ${OTHER}`,
        () =>
          POST(
            app,
            `/api/v1/boards/${boardId}/design-kits`,
            { kit: "plain", locale: "en" },
            withKey(),
          ),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await sheet()).toBe(OTHER);
      expect(await shas()).toEqual(before);
      expect(await db.$count(screenParts)).toBe(parts);
    },
  },
  "POST /api/v1/boards/{id}/design-library": {
    name: "a component written over beside another's write of it is refused, 412, that write kept",
    run: async () => {
      const { boardId, projectId, organizationId } = await shop();
      const [other] = await db
        .insert(boards)
        .values({ organizationId, projectId, name: "Refonte" })
        .returning({ id: boards.id });
      const otherId = other?.id ?? "";
      const take = (over?: string) =>
        POST(
          app,
          `/api/v1/boards/${otherId}/design-library`,
          { from: boardId, components: [{ name: "nav", over }] },
          withKey(),
        );
      expect((await take()).status).toBe(200);
      const here = and(eq(screenParts.boardId, otherId), eq(screenParts.path, "parts/nav.html"));
      const part = async () => (await db.select().from(screenParts).where(here))[0]?.fileSha256;
      const taken = await part();
      const [origin] = await db.select().from(designOrigins);
      // The original moves, so there is something to write over.
      await db
        .update(screenParts)
        .set({ fileSha256: "1".repeat(64) })
        .where(eq(screenParts.boardId, boardId));
      const answer = await beside(
        (tx) => tx`update screen_part set file_sha256 = ${OTHER} where board_id = ${otherId}`,
        () => take(taken),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await part()).toBe(OTHER);
      expect(await db.select().from(designOrigins)).toEqual(origin ? [origin] : []);
      expect(await db.$count(designChanges)).toBe(0);
    },
  },
  "POST /api/v1/design-changes/{id}/undo": {
    name: "an undo beside another's write of one of its files is refused whole, 412, that write kept",
    run: async () => {
      const { link, change } = await shop();
      const { json } = await change();
      expectSuccess<DesignChangeResultDTO>(json);
      const before = await shas();
      const answer = await beside(
        (tx) => tx`update screen set file_sha256 = ${OTHER} where path = 'home.html'`,
        () => POST(app, `/api/v1/design-changes/${json.data.id}/undo`, undefined, keyed(link)),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect(await shas()).toEqual(
        before.map((row) => (row.path === "home.html" ? { ...row, sha256: OTHER } : row)),
      );
      expect((await db.select().from(designChanges))[0]?.undoneAt).toBeNull();
    },
  },
} satisfies Record<WriteRouteOf<"design">, Case>;
