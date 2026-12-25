import { beforeEach, describe, expect, it } from "bun:test";
import { AGENT_CAPABILITIES, type AgentCapability } from "@app/types/modules/agents/enums";
import type { RestoredDTO, VersionDetailDTO, VersionDTO } from "@app/types/modules/versions/dto";
import { eq } from "drizzle-orm";
import { archiveEntries, boardNodes, boards, boardVersions, screens } from "../../../src/db/schema";
import { without } from "../../../src/modules/versions/snapshot";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, setTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestUser,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { sendsJobs } from "../../helpers/jobs";
import { DELETE, GET, POST, withAgent, withAuth } from "../../helpers/request";
import { maquettesOf, screenOn, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { versionsIsolation } from "./versions.isolation";

/** `versions`: a board's history, a version named, looked at and restored (HIS-01 to HIS-07). */
const app = createTestApp();

const key = () => withAuth({ headers: { "idempotency-key": crypto.randomUUID() } });
const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });

// A restore asks for its screens' images again: jobs enqueued in its transaction.
sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

/** Camille, owner, on Maquettes app: a zone on its first page, the screen « Accueil » in it. */
async function maquettes() {
  const { user, org } = await signInMember("owner", { person: { name: "Camille" } });
  const { projectId, boardId, pageId, otherPageId } = await maquettesOf(org.id);
  const zone = crypto.randomUUID();
  const drawn = await POST(
    app,
    `/api/v1/pages/${pageId}/changes`,
    {
      changes: [
        {
          op: "create",
          id: zone,
          kind: "zone",
          parentId: null,
          name: "Onboarding",
          x: 0,
          y: 0,
          w: 900,
          h: 900,
        },
      ],
    },
    key(),
  );
  expect(drawn.status).toBe(200);
  const screenId = await screenOn(org.id, boardId, pageId, { parentNodeId: zone, x: 40, y: 60 });
  return { camille: user, org, projectId, boardId, pageId, otherPageId, zone, screenId };
}

async function named(boardId: string, name: string): Promise<VersionDTO> {
  const answer = await POST(app, `/api/v1/boards/${boardId}/versions`, { name }, key());
  expect(answer.status).toBe(201);
  expectSuccess<VersionDTO>(answer.json);
  return answer.json.data;
}

async function history(boardId: string): Promise<VersionDTO[]> {
  const answer = await GET(app, `/api/v1/boards/${boardId}/versions`, withAuth());
  expect(answer.status).toBe(200);
  expectSuccess<VersionDTO[]>(answer.json);
  return answer.json.data;
}

async function look(id: string): Promise<VersionDetailDTO> {
  const answer = await GET(app, `/api/v1/versions/${id}`, withAuth());
  expect(answer.status).toBe(200);
  expectSuccess<VersionDetailDTO>(answer.json);
  return answer.json.data;
}

const move = (pageId: string, id: string, x: number, y: number) =>
  POST(app, `/api/v1/pages/${pageId}/changes`, { changes: [{ op: "move", id, x, y }] }, key());

describe("a board's history", () => {
  it("HIS-03, HIS-01: the state named is kept under its name, and listed newest first with who it is from", async () => {
    const { camille, boardId } = await maquettes();
    expect(await history(boardId)).toEqual([]);
    const first = await named(boardId, "Avant la refonte");
    expect(first).toMatchObject({
      boardId,
      kind: "named",
      name: "Avant la refonte",
      madeBy: { id: camille.id, name: "Camille" },
      agent: null,
      // Its one screen, counted against nothing before it.
      screensChanged: 1,
    });
    const second = await named(boardId, "Validé par Camille");
    expect(second.screensChanged).toBe(0);
    expect((await history(boardId)).map((one) => one.name)).toEqual([
      "Validé par Camille",
      "Avant la refonte",
    ]);
  });

  it("HIS-01: a change by hand after half an hour of none keeps the state the board was left in", async () => {
    const { boardId, pageId, zone } = await maquettes();
    // A change by hand, just now: nothing is kept for the next one.
    expect((await move(pageId, zone, 100, 0)).status).toBe(200);
    expect(await history(boardId)).toEqual([]);
    // Half an hour passes with no change.
    await db
      .update(boards)
      .set({ lastHandChangeAt: new Date(Date.now() - 31 * 60_000) })
      .where(eq(boards.id, boardId));
    expect((await move(pageId, zone, 400, 0)).status).toBe(200);
    const [kept, ...others] = await history(boardId);
    expect(others).toEqual([]);
    expect(kept).toMatchObject({ kind: "pause", name: null });
    // What the pause left, not what the change that followed made of it.
    expect((await look(kept?.id ?? "")).page.nodes.map((node) => [node.id, node.x])).toEqual([
      [zone, 100],
    ]);
    // The change that followed made the board's last change now: the next keeps nothing.
    expect((await move(pageId, zone, 500, 0)).status).toBe(200);
    expect(await history(boardId)).toHaveLength(1);
  });

  it("AGT-09, HIS-01: an agent's pass is one version, and what was changed by hand before it is kept first", async () => {
    const { camille, org, projectId, boardId, pageId, zone } = await maquettes();
    const link = await insertTestAgentLink(camille.id, org.id, {
      projects: [projectId],
      capabilities: AGENT_CAPABILITIES,
      name: "Claude Code · MacBook",
    });
    const written = (x: number) =>
      POST(
        app,
        `/api/v1/pages/${pageId}/changes`,
        { changes: [{ op: "move", id: zone, x, y: 0 }] },
        withAgent(link.secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
      );
    const zoneAt = async (version: VersionDTO | undefined) =>
      (await look(version?.id ?? "")).page.nodes.map((node) => node.x);
    // Its first write: what Camille drew by hand, in no version yet, is kept before the pass begins.
    expect((await written(100)).status).toBe(200);
    expect((await history(boardId)).map((one) => one.kind)).toEqual(["pause"]);
    // The pass carried on: no version more.
    expect((await written(200)).status).toBe(200);
    expect(await history(boardId)).toHaveLength(1);
    // Camille's change by hand ends it: the whole pass is one version, named by its agent.
    expect((await move(pageId, zone, 300, 0)).status).toBe(200);
    const [pass, before, ...others] = await history(boardId);
    expect(others).toEqual([]);
    expect(pass).toMatchObject({ kind: "pass", agent: "Claude Code · MacBook", name: null });
    expect(before).toMatchObject({ kind: "pause", agent: null });
    // What the pass left, and what stood before it: restoring the latter undoes the pass alone.
    expect(await zoneAt(pass)).toEqual([200]);
    expect(await zoneAt(before)).toEqual([0]);
    // The pass is over: the next change by hand keeps nothing more.
    expect((await move(pageId, zone, 400, 0)).status).toBe(200);
    expect(await history(boardId)).toHaveLength(2);
  });

  it("AGT-09: a pass left idle is over once someone looks, and another agent's write ends the one under way", async () => {
    const { camille, org, projectId, boardId, pageId, zone } = await maquettes();
    const linked = (name: string) =>
      insertTestAgentLink(camille.id, org.id, {
        projects: [projectId],
        capabilities: AGENT_CAPABILITIES,
        name,
      });
    const [claude, cursor] = [await linked("Claude Code"), await linked("Cursor")];
    const written = (secret: string, x: number) =>
      POST(
        app,
        `/api/v1/pages/${pageId}/changes`,
        { changes: [{ op: "move", id: zone, x, y: 0 }] },
        withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
      );
    const kinds = async () => (await history(boardId)).map((one) => [one.kind, one.agent]);
    expect((await written(claude.secret, 100)).status).toBe(200);
    // Under way a moment ago: looking at the history leaves it open, and the board says who writes.
    expect(await kinds()).toEqual([["pause", null]]);
    const said = async () =>
      (
        await GET<{ data: { pass: { agent: string } | null } }>(
          app,
          `/api/v1/boards/${boardId}`,
          withAuth(),
        )
      ).json.data.pass;
    expect(await said()).toMatchObject({ agent: "Claude Code" });
    // Six minutes pass with no write of its link.
    const [wrote, began] = [6 * 60_000, 7 * 60_000].map((ago) => new Date(Date.now() - ago));
    await db
      .update(boards)
      .set({ openPassAt: wrote, lastHandChangeAt: new Date(Date.now() - 8 * 60_000) })
      .where(eq(boards.id, boardId));
    await db
      .update(boardVersions)
      .set({ createdAt: began })
      .where(eq(boardVersions.boardId, boardId));
    // Idle, it is over: the board no longer says it under way, even before anyone looks.
    expect(await said()).toBeNull();
    expect(await kinds()).toEqual([
      ["pass", "Claude Code"],
      ["pause", null],
    ]);
    // Kept once: looking again keeps nothing more. It is of when its agent last wrote, not of now.
    const [pass, ...earlier] = await history(boardId);
    expect(earlier).toHaveLength(1);
    expect(Math.abs(Date.parse(pass?.createdAt ?? "") - Number(wrote))).toBeLessThan(1000);
    // Its link writes again, nothing by hand since: another pass, with nothing to keep before it.
    expect((await written(claude.secret, 200)).status).toBe(200);
    expect(await history(boardId)).toHaveLength(2);
    // Another agent's write ends it.
    expect((await written(cursor.secret, 300)).status).toBe(200);
    expect(await kinds()).toEqual([
      ["pass", "Claude Code"],
      ["pass", "Claude Code"],
      ["pause", null],
    ]);
    const [row] = await db
      .select({ link: boards.openPassLinkId, agent: boards.openPassAgent })
      .from(boards)
      .where(eq(boards.id, boardId));
    expect(row).toEqual({ link: cursor.id, agent: "Cursor" });
  });

  it("HIS-02: a version looked at shows its page as it was, each screen the same, rewritten since or gone", async () => {
    const { org, boardId, pageId, screenId, zone } = await maquettes();
    const other = await screenOn(org.id, boardId, pageId, { x: 2000, y: 0 });
    const version = await named(boardId, "Deux écrans");
    const before = await look(version.id);
    expect(before.pages.map((page) => page.name)).toEqual(["Page 1", "Page 2"]);
    expect(before.page.nodes.map((node) => [node.id, node.kind])).toEqual([[zone, "zone"]]);
    expect(before.page.screens.map((screen) => [screen.id, screen.state]).sort()).toEqual(
      [
        [screenId, "same"],
        [other, "same"],
      ].sort(),
    );
    expect(before.page.screens.every((screen) => screen.url !== null)).toBe(true);
    // One rewritten, the other deleted: the version says so, and shows neither's file of now.
    await db.update(screens).set({ fileSha256: "1" }).where(eq(screens.id, screenId));
    expect((await DELETE(app, `/api/v1/screens/${other}`, removed)).status).toBe(204);
    const after = await look(version.id);
    expect(
      after.page.screens.map((screen) => [screen.id, screen.state, screen.url]).sort(),
    ).toEqual(
      [
        [screenId, "changed", null],
        [other, "gone", null],
      ].sort(),
    );
  });

  it("HIS-07: an automatic version past its 30 days is no longer listed nor read; a named one stays", async () => {
    const { boardId, pageId, zone } = await maquettes();
    // A change by hand, half an hour of none, then another: the state left is kept, automatically.
    await move(pageId, zone, 10, 10);
    await db
      .update(boards)
      .set({ lastHandChangeAt: new Date(Date.now() - 31 * 60_000) })
      .where(eq(boards.id, boardId));
    await move(pageId, zone, 20, 20);
    const [pause] = await history(boardId);
    expect(pause?.kind).toBe("pause");
    const kept = await named(boardId, "À garder");
    await db
      .update(boardVersions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(boardVersions.kind, "pause"));
    expect((await history(boardId)).map((one) => one.id)).toEqual([kept.id]);
    const gone = await GET(app, `/api/v1/versions/${pause?.id}`, withAuth());
    expect(gone.status).toBe(404);
    expectFail(gone.json, "VERSION_NOT_FOUND");
  });

  it("HIS-06: who may only look reads the history, and neither names nor restores", async () => {
    const { org, boardId } = await maquettes();
    const version = await named(boardId, "V1");
    const lea = await insertTestUser({ name: "Léa" });
    await addTestMember(org.id, lea.id, "viewer");
    await setTestUser(lea, createTestSession(lea.id, { activeOrganizationId: org.id }));
    expect((await history(boardId)).map((one) => one.id)).toEqual([version.id]);
    for (const refused of [
      await POST(app, `/api/v1/boards/${boardId}/versions`, { name: "Moi" }, key()),
      await POST(app, `/api/v1/versions/${version.id}/restore`, undefined, key()),
    ]) {
      expect(refused.status).toBe(403);
      expectFail(refused.json, "FORBIDDEN");
    }
  });
});

describe("a version restored", () => {
  it("HIS-04: the state replaced is kept first, then the whole board is back: what it lacks goes to the archives, what it holds leaves them", async () => {
    const { org, boardId, pageId, zone, screenId } = await maquettes();
    const version = await named(boardId, "Avant");
    // Since: the zone moved, « Accueil » deleted, a screen added, a section drawn.
    await move(pageId, zone, 3000, 3000);
    expect((await DELETE(app, `/api/v1/screens/${screenId}`, removed)).status).toBe(204);
    const added = await screenOn(org.id, boardId, pageId, { x: 5000, y: 0 });
    const section = crypto.randomUUID();
    await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      {
        changes: [
          {
            op: "create",
            id: section,
            kind: "section",
            parentId: zone,
            name: "Plus tard",
            x: 3010,
            y: 3010,
            w: 100,
            h: 100,
          },
        ],
      },
      key(),
    );
    const archivedBefore = await db
      .select({ subjectId: archiveEntries.subjectId })
      .from(archiveEntries);
    expect(archivedBefore.map((row) => row.subjectId)).toEqual([screenId]);

    const answer = await POST(app, `/api/v1/versions/${version.id}/restore`, undefined, key());
    expect(answer.status).toBe(200);
    expectSuccess<RestoredDTO>(answer.json);
    const kept = answer.json.data.kept;
    expect(kept).toMatchObject({ kind: "restore", boardId });

    // The page is back as the version held it.
    const nodes = await db.select().from(boardNodes).where(eq(boardNodes.pageId, pageId));
    expect(nodes.map((node) => [node.id, node.x, node.y, node.archivedAt])).toEqual([
      [zone, 0, 0, null],
    ]);
    const rows = await db.select().from(screens).where(eq(screens.boardId, boardId));
    const state = new Map(rows.map((row) => [row.id, row.archivedAt === null]));
    expect([state.get(screenId), state.get(added)]).toEqual([true, false]);
    // « Accueil » left the archives; the screen the version lacks went there.
    const archived = await db.select({ subjectId: archiveEntries.subjectId }).from(archiveEntries);
    expect(archived.map((row) => row.subjectId)).toEqual([added]);

    // What the restore replaced is a version too: restoring it brings the later state back.
    const back = await POST(app, `/api/v1/versions/${kept.id}/restore`, undefined, key());
    expect(back.status).toBe(200);
    const again = await db.select().from(boardNodes).where(eq(boardNodes.pageId, pageId));
    expect(again.map((node) => [node.id, node.x]).sort()).toEqual(
      [
        [zone, 3000],
        [section, 3010],
      ].sort(),
    );
    const later = new Map(
      (await db.select().from(screens).where(eq(screens.boardId, boardId))).map((row) => [
        row.id,
        row.archivedAt === null,
      ]),
    );
    expect([later.get(screenId), later.get(added)]).toEqual([false, true]);
    expect((await history(boardId)).map((one) => one.kind)).toEqual([
      "restore",
      "restore",
      "named",
    ]);
  });

  it("BRD-06, BRD-52: brings back a drawing in its zone, and the groups, the lock and the layer of each", async () => {
    const { boardId, pageId, zone, screenId } = await maquettes();
    const note = crypto.randomUUID();
    const held = { group: ["g1"], locked: true, layer: 2 };
    const write = (changes: object[]) =>
      POST(app, `/api/v1/pages/${pageId}/changes`, { changes }, key());
    const object = { kind: "note", text: "N", ...held };
    const drawn = { op: "create", id: note, kind: "object", object, parentId: zone };
    await write([
      { ...drawn, x: 1, y: 1, w: 50, h: 50 },
      { op: "hold", id: zone, ...held },
      { op: "holdScreen", id: screenId, ...held },
    ]);
    const version = await named(boardId, "Tenu");
    const seen = await look(version.id);
    expect(seen.page.nodes.find((one) => one.id === zone)).toMatchObject(held);
    expect(seen.page.nodes.find((one) => one.id === note)).toMatchObject({ parentId: zone });
    expect(seen.page.screens).toEqual([expect.objectContaining(held)]);
    const none = { group: null, locked: null, layer: null };
    await write([
      { op: "remove", id: note },
      { op: "holdScreen", id: screenId, ...none },
      { op: "hold", id: zone, ...none },
      { op: "remove", id: zone },
    ]);
    const back = await POST(app, `/api/v1/versions/${version.id}/restore`, undefined, key());
    expect(back.status).toBe(200);
    const rows = await db.select().from(boardNodes).where(eq(boardNodes.pageId, pageId));
    expect(rows.find((one) => one.id === zone)).toMatchObject({ held, archivedAt: null });
    expect(rows.find((one) => one.id === note)).toMatchObject({ parentId: zone, object });
    const [screen] = await db.select().from(screens).where(eq(screens.id, screenId));
    expect(screen).toMatchObject({ held, parentNodeId: zone });
  });

  it("AGT-05: an agent's restore needs what it does: `arrange` moves alone, `delete` for what it archives, `write_screens` for a file it changes or brings back", async () => {
    const { camille, org, projectId, boardId, pageId, zone, screenId } = await maquettes();
    const restore = async (id: string, capabilities: readonly AgentCapability[]) => {
      const { secret } = await insertTestAgentLink(camille.id, org.id, {
        projects: [projectId],
        capabilities,
      });
      return POST(
        app,
        `/api/v1/versions/${id}/restore`,
        undefined,
        withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
      );
    };
    const refused = async (id: string, capabilities: readonly AgentCapability[]) => {
      const before = await history(boardId);
      const answer = await restore(id, capabilities);
      expect(answer.status).toBe(403);
      expectFail(answer.json, "AGENT_CAPABILITY_MISSING");
      // Nothing kept, nothing changed.
      expect(await history(boardId)).toEqual(before);
    };
    const start = await named(boardId, "Départ");
    // Moved alone: arranging gives it back.
    await move(pageId, zone, 3000, 0);
    expect((await restore(start.id, ["arrange"])).status).toBe(200);

    // A screen's file changed since: what the restore writes is a screen.
    const sha256 = "1".repeat(64);
    await db.update(screens).set({ fileSha256: sha256 }).where(eq(screens.id, screenId));
    await refused(start.id, ["arrange", "delete"]);
    const [kept] = await db.select().from(screens).where(eq(screens.id, screenId));
    expect(kept?.fileSha256).toBe(sha256);
    expect((await restore(start.id, ["arrange", "write_screens"])).status).toBe(200);

    // A screen added since: the restore archives it.
    const added = await screenOn(org.id, boardId, pageId, { x: 5000 });
    const full = await named(boardId, "Deux écrans");
    await refused(start.id, ["arrange", "write_screens"]);
    const [still] = await db.select().from(screens).where(eq(screens.id, added));
    expect(still?.archivedAt).toBeNull();
    expect((await restore(start.id, ["arrange", "delete"])).status).toBe(200);
    // And the version that holds it brings it back: a write.
    await refused(full.id, ["arrange", "delete"]);
    expect((await restore(full.id, AGENT_CAPABILITIES)).status).toBe(200);
  });

  it("leaves out what was deleted for good since, with what it held", () => {
    const page = { id: "p", name: "Page 1", position: 0 };
    const node = (id: string, parentId: string | null, depth: number) => ({
      id,
      pageId: "p",
      kind: depth === 0 ? ("zone" as const) : ("section" as const),
      parentId,
      depth,
      name: id,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      object: null,
      color: null,
    });
    const screen = (id: string, parentId: string | null) => ({
      id,
      pageId: "p",
      parentId,
      title: id,
      path: `${id}.html`,
      fileKey: `k/${id}` as never,
      sha256: id,
      sizeBytes: 1,
      parts: [],
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    const snapshot = {
      pages: [page],
      nodes: [node("z", null, 0), node("s", "z", 1), node("kept", null, 0)],
      screens: [screen("in-s", "s"), screen("on-page", null), screen("erased", null)],
    };
    // A drawing's level is 0 in any section: it goes with an erased one all the same.
    const drawing = { ...node("drawn", "s", 0), kind: "object" as const };
    const drawn = { ...snapshot, nodes: [drawing, ...snapshot.nodes] };
    const left = without(drawn, new Set(["z", "erased"]));
    expect(left.nodes.map((one) => one.id)).toEqual(["kept"]);
    expect(left.screens.map((one) => one.id)).toEqual(["on-page"]);
    expect(without(snapshot, new Set(["p"]))).toEqual({ pages: [], nodes: [], screens: [] });
  });
});

describeIsolation(versionsIsolation);
