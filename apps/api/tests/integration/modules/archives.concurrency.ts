import { expect } from "bun:test";
import type { WriteRouteOf } from "@app/types";
import { withTransaction } from "../../../src/db/tenant";
import { archivableHook, archiveSubject } from "../../../src/modules/archives";
import { expectFail } from "../../helpers/assertions";
import { signInMember } from "../../helpers/auth-mock";
import { beside, type Case } from "../../helpers/concurrency";
import { grantTo } from "../../helpers/factories";
import { DELETE, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

/** Every write of `archives` beside a connection holding its rows, or the typecheck refuses. */

const app = createTestApp();

/** An owner signed in, a screen of theirs in the archives, its owner a stand-in for `screens`. */
async function archivedScreen() {
  const { user: owner, org } = await signInMember("owner");
  archivableHook.set({ screen: { restore: async () => null, purge: async () => {} } });
  const entry = await withTransaction((tx) =>
    archiveSubject(
      grantTo(org.id),
      owner.id,
      {
        kind: "screen",
        subjectId: crypto.randomUUID(),
        label: "Paiement 07",
        place: null,
        holds: null,
        within: {},
      },
      tx,
    ),
  );
  return { entryId: entry.id };
}

export const ARCHIVES_CASES = {
  "POST /api/v1/archives/{id}/restore": {
    name: "a restore beside the purge that took the entry first answers 404",
    run: async () => {
      const { entryId } = await archivedScreen();
      const answer = await beside(
        (tx) => tx`delete from archive_entry where id = ${entryId}`,
        () => POST(app, `/api/v1/archives/${entryId}/restore`, {}, withAuth()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "ARCHIVE_ENTRY_NOT_FOUND");
    },
  },
  "DELETE /api/v1/archives/{id}": {
    name: "a deletion for good beside a restore that took the entry first answers 404",
    run: async () => {
      const { entryId } = await archivedScreen();
      const answer = await beside(
        (tx) => tx`delete from archive_entry where id = ${entryId}`,
        () => DELETE(app, `/api/v1/archives/${entryId}`, withAuth()),
      );
      expect(answer.status).toBe(404);
      expectFail(answer.json, "ARCHIVE_ENTRY_NOT_FOUND");
    },
  },
} satisfies Record<WriteRouteOf<"archives">, Case>;
