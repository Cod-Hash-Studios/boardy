import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import type { DeliveryDTO } from "@app/types/modules/design/dto";
import { boardVersions } from "../../../src/db/schema";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { db } from "../../helpers/db";
import { GET, POST, withAuth } from "../../helpers/request";
import { maquettesOf, screenOn, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `versions` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });

/** An owner signed in on Maquettes app, with a version of its empty first page. */
async function kept() {
  const { user, org } = await signInMember("owner");
  startScreensStore();
  const { boardId, pageId } = await maquettesOf(org.id);
  const [version] = await db
    .insert(boardVersions)
    .values({
      organizationId: org.id,
      boardId,
      kind: "named",
      name: "Avant",
      madeByUserId: user.id,
      snapshot: { pages: [{ id: pageId, name: "Page 1", position: 0 }], nodes: [], screens: [] },
    })
    .returning({ id: boardVersions.id });
  if (!version) throw new Error("no version");
  return { boardId, versionId: version.id };
}

export const VERSIONS_CASES = {
  "POST /api/v1/boards/{id}/versions": {
    name: "a state named beside the board's deletion answers 404 and keeps nothing",
    run: async () => {
      const { boardId } = await kept();
      const answer = await beside(
        (tx) => tx`delete from board where id = ${boardId}`,
        () => POST(app, `/api/v1/boards/${boardId}/versions`, { name: "Trop tard" }, key()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "BOARD_NOT_FOUND");
    },
  },
  "POST /api/v1/boards/{id}/deliveries": {
    name: "a delivery beside a write of a screen it is of answers 412, nothing said delivered",
    run: async () => {
      const { org } = await signInMember("owner");
      startScreensStore();
      const { boardId, pageId } = await maquettesOf(org.id);
      await screenOn(org.id, boardId, pageId);
      const { json } = await GET(app, `/api/v1/boards/${boardId}/delivery`, withAuth());
      expectSuccess<DeliveryDTO>(json);
      const answer = await beside(
        async (tx) => {
          await tx`select id from board where id = ${boardId} for update`;
          await tx`update screen set file_sha256 = ${"0".repeat(64)}`;
        },
        () => POST(app, `/api/v1/boards/${boardId}/deliveries`, { state: json.data.state }, key()),
      );
      expect(answer.status).toBe(412);
      expectFail(answer.json, "REVISION_CHANGED");
      expect((await db.select().from(boardVersions)).length).toBe(0);
    },
  },
  "POST /api/v1/versions/{id}/restore": {
    name: "a restore beside the board's archiving answers 404 and writes nothing back",
    run: async () => {
      const { boardId, versionId } = await kept();
      const answer = await beside(
        (tx) => tx`update board set archived_at = now() where id = ${boardId}`,
        () => POST(app, `/api/v1/versions/${versionId}/restore`, undefined, key()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "VERSION_NOT_FOUND");
      expect((await db.select().from(boardVersions)).length).toBe(1);
    },
  },
} satisfies Record<WriteRouteOf<"versions">, Case>;
