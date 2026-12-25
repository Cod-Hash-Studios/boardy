import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { ArchiveEntryDTO } from "@app/types/modules/archives/dto";
import { DAY } from "@app/utils/time";
import { archiveEntries } from "../../../src/db/schema";
import { grantAccess, withTransaction } from "../../../src/db/tenant";
import {
  archivableHook,
  archiveSubject,
  archiveSubscribersHook,
  type PurgeHow,
  purgeExpiredArchives,
} from "../../../src/modules/archives";
import { clearTestUser, useRealAuth } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { addTestMember, insertTestUser } from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { RealAuthClient, signUpWithOrganization } from "../../helpers/real-auth";
import { createTestApp } from "../../helpers/test-app";
import { archivesIsolation } from "./archives.isolation";

/** `archives`: what was deleted, its restore, its deletion for good, its 30 days (ARC-01 to ARC-07). */
const app = createTestApp();

/** Stands in for `screens` and `boards`, which own their kinds once built. */
const screens = new Map<string, { archived: boolean; board: string }>();
const archivedBoards = new Set<string>();
const followed: string[] = [];
let purged: { id: string; how: PurgeHow }[] = [];
let restore: () => void = () => {};

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
  screens.clear();
  archivedBoards.clear();
  followed.length = 0;
  purged = [];
  const kinds = archivableHook.get();
  const subscribers = archiveSubscribersHook.get();
  archivableHook.set({
    screen: {
      async restore(_grant, entry) {
        const screen = screens.get(entry.subjectId);
        if (screen && archivedBoards.has(screen.board)) return { heldBy: "Maquettes app" };
        if (screen) screen.archived = false;
        return null;
      },
      async purge(_grant, entry, how) {
        screens.delete(entry.subjectId);
        purged.push({ id: entry.subjectId, how });
      },
    },
  });
  archiveSubscribersHook.set([
    {
      kinds: ["screen"],
      async archived(_grant, entry) {
        followed.push(`archived ${entry.label}`);
      },
      async restored(_grant, entry) {
        followed.push(`restored ${entry.label}`);
      },
      async purged(_grant, entry, how) {
        followed.push(`purged ${entry.label} ${how}`);
      },
    },
  ]);
  restore = () => {
    archivableHook.set(kinds);
    archiveSubscribersHook.set(subscribers);
  };
});

afterEach(() => restore());

async function world() {
  const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
  const grant = grantAccess(owner.organizationId, "member");
  const screenId = crypto.randomUUID();
  screens.set(screenId, { archived: true, board: "maquettes" });
  await withTransaction((tx) =>
    archiveSubject(
      grant,
      owner.userId,
      {
        kind: "screen",
        subjectId: screenId,
        label: "Paiement 07",
        place: { kind: "board", name: "Maquettes app" },
        holds: null,
        within: { boardId: "maquettes" },
      },
      tx,
    ),
  );
  const [entry] = await db.select().from(archiveEntries);
  if (!entry) throw new Error("no entry");
  return { owner, screenId, entryId: entry.id };
}

async function asRole(organizationId: string, role: "editor" | "viewer", email: string) {
  const person = await insertTestUser({ email });
  await addTestMember(organizationId, person.id, role);
  const client = new RealAuthClient(app);
  await client.signIn(email);
  await client.call("/api/auth/organization/set-active", { organizationId });
  return client;
}

describe("the archives", () => {
  it("ARC-01: says nothing waits there", async () => {
    const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
    const listed = await owner.client.call<ApiResponse<ArchiveEntryDTO[]>>("/api/v1/archives");
    expect(listed.json.data).toEqual([]);
  });

  it("ARC-06: says what each was, where, who deleted it and its days left; its followers heard", async () => {
    const { owner } = await world();
    const listed = await owner.client.call<ApiResponse<ArchiveEntryDTO[]>>("/api/v1/archives");
    expect(listed.json.data).toEqual([
      expect.objectContaining({
        kind: "screen",
        label: "Paiement 07",
        place: { kind: "board", name: "Maquettes app" },
        deletedBy: { name: expect.any(String), agent: null },
        daysLeft: 30,
      }),
    ]);
    expect(followed).toEqual(["archived Paiement 07"]);
  });

  it("ARC-02: a restore brings it back where it was and the entry leaves", async () => {
    const { owner, screenId, entryId } = await world();
    const answer = await owner.client.call(`/api/v1/archives/${entryId}/restore`, {});
    expect(answer.status).toBe(200);
    expect(screens.get(screenId)?.archived).toBe(false);
    expect(await db.select().from(archiveEntries)).toEqual([]);
    expect(followed).toEqual(["archived Paiement 07", "restored Paiement 07"]);
  });

  it("ARC-03: refuses a restore while what held it waits archived too", async () => {
    const { owner, entryId } = await world();
    archivedBoards.add("maquettes");
    const refused = await owner.client.call<{ code?: string }>(
      `/api/v1/archives/${entryId}/restore`,
      {},
    );
    expect({ status: refused.status, code: refused.json.code }).toEqual({
      status: 409,
      code: "ARCHIVE_PARENT_ARCHIVED",
    });
    expect((await db.select().from(archiveEntries)).length).toBe(1);
  });

  it("ARC-04: an owner deletes for good, erasing it everywhere", async () => {
    const { owner, screenId, entryId } = await world();
    const answer = await owner.client.call(
      `/api/v1/archives/${entryId}`,
      undefined,
      {},
      "DELETE" as "PATCH",
    );
    expect(answer.status).toBe(204);
    expect(purged).toEqual([{ id: screenId, how: "erase" }]);
    expect(followed.at(-1)).toBe("purged Paiement 07 erase");
  });

  it("ARC-05: an editor restores but never deletes for good; a viewer has no archives", async () => {
    const { owner, entryId } = await world();
    const editor = await asRole(owner.organizationId, "editor", "julian@test.dev");
    const viewer = await asRole(owner.organizationId, "viewer", "jerome@test.dev");
    expect(
      (await editor.call(`/api/v1/archives/${entryId}`, undefined, {}, "DELETE" as "PATCH")).status,
    ).toBe(403);
    expect((await viewer.call("/api/v1/archives")).status).toBe(403);
    expect((await editor.call(`/api/v1/archives/${entryId}/restore`, {})).status).toBe(200);
  });

  it("ARC-07: past 30 days it leaves the archives, through its owner's purge", async () => {
    const { screenId } = await world();
    expect(await purgeExpiredArchives(new Date(Date.now() + 29 * DAY))).toBe(0);
    expect(await purgeExpiredArchives(new Date(Date.now() + 31 * DAY))).toBe(1);
    expect(purged).toEqual([{ id: screenId, how: "expire" }]);
    expect(await db.select().from(archiveEntries)).toEqual([]);
  });
});

it("ARC-07: an entry whose purge fails is reported and passed over, never blocking the next", async () => {
  const { owner } = await world();
  const grant = grantAccess(owner.organizationId, "member");
  const failing = crypto.randomUUID();
  screens.set(failing, { archived: true, board: "maquettes" });
  await withTransaction((tx) =>
    archiveSubject(
      grant,
      owner.userId,
      { kind: "screen", subjectId: failing, label: "Cassé", place: null, holds: null, within: {} },
      tx,
    ),
  );
  const kinds = archivableHook.get();
  archivableHook.set({
    screen: {
      restore: async () => null,
      async purge(_grant, entry, how) {
        if (entry.subjectId === failing) throw new Error("planted");
        purged.push({ id: entry.subjectId, how });
      },
    },
  });
  expect(await purgeExpiredArchives(new Date(Date.now() + 31 * DAY))).toBe(1);
  expect((await db.select().from(archiveEntries)).map((row) => row.label)).toEqual(["Cassé"]);
  archivableHook.set(kinds);
});

describeIsolation(archivesIsolation);
