import { eq } from "drizzle-orm";
import { archiveEntries } from "../../../src/db/schema";
import { withTransaction } from "../../../src/db/tenant";
import { archivableHook, archiveSubject } from "../../../src/modules/archives";
import { clearTestUser } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { grantTo, type TestOrganization, type TestUser } from "../../helpers/factories";
import { type IsolationSuite, signInSender, twoOrganizations } from "../../helpers/isolation";
import { DELETE, GET, POST, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

interface ArchivesWorld {
  alice: TestUser;
  orgA: TestOrganization;
  bob: TestUser;
  orgB: TestOrganization;
  entryId: string;
}

const entryOf = async (world: ArchivesWorld) =>
  (await db.select().from(archiveEntries).where(eq(archiveEntries.id, world.entryId)))[0] ?? null;

/** A screen of A in the archives, its owner a stand-in for `screens`. */
export const archivesIsolation: IsolationSuite<ArchivesWorld> = {
  module: "archives",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  async arrange() {
    const { alice, orgA, bob, orgB } = await twoOrganizations();
    archivableHook.set({
      screen: { restore: async () => null, purge: async () => {} },
    });
    const entry = await withTransaction((tx) =>
      archiveSubject(
        grantTo(orgA.id),
        alice.id,
        {
          kind: "screen",
          subjectId: crypto.randomUUID(),
          label: "Paiement 07",
          place: { kind: "board", name: "Maquettes app" },
          holds: null,
          within: {},
        },
        tx,
      ),
    );
    return { alice, orgA, bob, orgB, entryId: entry.id };
  },
  cases: [
    {
      operation: "GET /api/v1/archives",
      async send(world, sender) {
        await signInSender(world, sender);
        return GET(app, "/api/v1/archives", withAuth());
      },
      expect: {
        hides: {
          shows: (json, world) =>
            (json as { data: { id: string }[] }).data.some((row) => row.id === world.entryId),
        },
      },
    },
    {
      operation: "POST /api/v1/archives/{id}/restore",
      async send(world, sender) {
        await signInSender(world, sender);
        return POST(app, `/api/v1/archives/${world.entryId}/restore`, {}, withAuth());
      },
      expect: { refuses: { status: 404, code: "ARCHIVE_ENTRY_NOT_FOUND" } },
      state: async (world) => (await entryOf(world)) !== null,
      audits: "archive_entry.restored",
    },
    {
      operation: "DELETE /api/v1/archives/{id}",
      async send(world, sender) {
        await signInSender(world, sender);
        return DELETE(app, `/api/v1/archives/${world.entryId}`, withAuth());
      },
      expect: { refuses: { status: 404, code: "ARCHIVE_ENTRY_NOT_FOUND" } },
      state: async (world) => (await entryOf(world)) !== null,
      audits: "archive_entry.purged",
    },
  ],
};
