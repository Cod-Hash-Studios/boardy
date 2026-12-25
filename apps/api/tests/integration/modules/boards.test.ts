import { beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { type ApiResponse, type RowsDelta, rowsPatch } from "@app/types";
import type { BoardPlayDTO } from "@app/types/modules/boards/dto";
import { nodeChangeSchema, screenChangeSchema } from "@app/types/modules/boards/inputs";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { and, eq, inArray, sql } from "drizzle-orm";
import { forgetSealedAnswers } from "../../../src/common/seal";
import {
  archiveEntries,
  auditLog,
  boardNodes,
  boardPages,
  boards,
  invitation,
  projects,
  shares,
} from "../../../src/db/schema";
import { grantAccess, withTransaction } from "../../../src/db/tenant";
import { lockBoard, lockPage } from "../../../src/modules/boards/queries";
import { clearTestUser, useRealAuth } from "../../helpers/auth-mock";
import { beside } from "../../helpers/concurrency";
import { countStatements, db, resetDb } from "../../helpers/db";
import { addTestMember, insertTestOrganization, insertTestUser } from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import { sendsJobs } from "../../helpers/jobs";
import { RealAuthClient, signedIn, signUpWithOrganization } from "../../helpers/real-auth";
import {
  base64,
  fillScreens,
  ONE_PIXEL_PNG,
  screenOn,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { BOARDS_RESTORE_RACES, BOARDS_REVISION_RACES } from "./boards.concurrency";
import { boardsIsolation, boardsIsolationMore } from "./boards.isolation";

/** `boards`: a project's boards, their pages and a page's arrangement (BRD-01 to BRD-10, PRJ-04, PRJ-05, PRJ-08, PRO-01). */
const app = createTestApp();
// An image sent for a board goes to `screens`' store.
startScreensStore();

type Answer<T> = ApiResponse<T> & { code?: string };

interface Node {
  id: string;
  kind: "zone" | "section" | "object";
  parentId: string | null;
  depth: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string | null;
  object: unknown;
}
interface Page {
  id: string;
  name: string;
  position: number;
  nodes: Node[];
  screens: unknown[];
  revision: number;
}
interface Board {
  id: string;
  name: string;
  pages: { id: string; name: string; position: number }[];
  page: Page;
  myAccess: string | null;
  background: string | null;
  revision: number;
  seal: string;
}
interface Card {
  id: string;
  name: string;
  figures: { pages: number; screens: number; people: number };
  lastChangedAt: string;
  myAccess: string;
  preview: {
    w: number;
    h: number;
    nodes: {
      id: string;
      kind: string;
      depth: number;
      x: number;
      y: number;
      w: number;
      h: number;
    }[];
  };
}
interface Changed {
  revision: number;
  applied: number;
  skipped: { id: string; reason: string; facet?: string }[];
}

// A batch that moves screens asks their board's preview again (`screens`' job).
sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
});

/** Nathaniel, owner of Cod'Hash, its project Pomelo and its board Maquettes app. */
async function pomelo() {
  const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
  const project = await owner.client.call<Answer<{ id: string }>>("/api/v1/projects", {
    name: "Pomelo",
    logo: { color: "#ff7a45" },
  });
  const board = await owner.client.call<Answer<Board>>(
    `/api/v1/projects/${project.json.data.id}/boards`,
    { name: "Maquettes app" },
  );
  return { ...owner, projectId: project.json.data.id, board: board.json.data };
}

function changes(client: RealAuthClient, pageId: string, list: unknown[], more: object = {}) {
  return client.call<Answer<Changed>>(
    `/api/v1/pages/${pageId}/changes`,
    { changes: list, ...more },
    { "idempotency-key": crypto.randomUUID() },
  );
}

async function readPage(client: RealAuthClient, pageId: string) {
  return (await client.call<Answer<Page>>(`/api/v1/pages/${pageId}`)).json.data;
}

const box = { x: 0, y: 0, w: 1000, h: 800 };

/** A zone and its four levels of sections, each in the one before: [zone, s1, s2, s3, s4]. */
function nested() {
  const ids = Array.from({ length: 5 }, () => crypto.randomUUID());
  return {
    ids,
    create: ids.map((id, level) => ({
      op: "create",
      id,
      kind: level === 0 ? "zone" : "section",
      parentId: level === 0 ? null : ids[level - 1],
      name: level === 0 ? "Onboarding" : `Niveau ${level}`,
      x: level * 10,
      y: level * 10,
      w: 1000 - level * 20,
      h: 800 - level * 20,
    })),
  };
}

describe("a page's zones and sections", () => {
  it("BRD-03: a section nests in a section down to four levels, each holding the one dropped in it", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    const made = await changes(client, board.page.id, create);
    expect(made.status).toBe(200);
    expect(made.json.data).toMatchObject({ applied: 5, skipped: [] });
    const page = await readPage(client, board.page.id);
    const byId = new Map(page.nodes.map((node) => [node.id, node]));
    expect(ids.map((id) => [byId.get(id)?.depth, byId.get(id)?.parentId])).toEqual([
      [0, null],
      [1, ids[0]],
      [2, ids[1]],
      [3, ids[2]],
      [4, ids[3]],
    ]);
  });

  it("BRD-03, BRD-10: the fifth level is passed over, too deep, and the rest of its batch applied", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    const fifth = crypto.randomUUID();
    const deeper = await changes(client, board.page.id, [
      { op: "rename", id: ids[0], name: "Renommée" },
      { op: "create", id: fifth, kind: "section", parentId: ids[4], ...box },
    ]);
    expect(deeper.status).toBe(200);
    expect(deeper.json.data).toMatchObject({
      applied: 1,
      skipped: [{ id: fifth, reason: "too_deep" }],
    });
    const page = await readPage(client, board.page.id);
    expect(page.nodes).toHaveLength(5);
    expect(page.nodes.find((node) => node.id === ids[0])?.name).toBe("Renommée");
  });

  it("BRD-03: a section dropped in another takes its depth, and one that would hold a fifth level is refused", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    const other = crypto.randomUUID();
    await changes(client, board.page.id, [
      ...create,
      { op: "create", id: other, kind: "section", parentId: ids[0], name: "Autre", ...box },
    ]);
    // s3 (with s4 in it) dropped in "Autre", at depth 1: s3 at 2, s4 at 3.
    const dropped = await changes(client, board.page.id, [
      { op: "reparent", id: ids[3], parentId: other, x: 20, y: 20 },
    ]);
    expect(dropped.status).toBe(200);
    let page = await readPage(client, board.page.id);
    const depthOf = (id: string | undefined) => page.nodes.find((node) => node.id === id)?.depth;
    expect([depthOf(ids[3]), depthOf(ids[4])]).toEqual([2, 3]);
    expect(page.nodes.find((node) => node.id === ids[3])?.parentId).toBe(other);
    // "Autre" (holding s3 and s4) dropped in s2, at depth 2: s4 would sit at 5.
    const tooDeep = await changes(client, board.page.id, [
      { op: "reparent", id: other, parentId: ids[2], x: 0, y: 0 },
    ]);
    expect(tooDeep.json.data.skipped).toEqual([{ id: other, reason: "too_deep" }]);
    page = await readPage(client, board.page.id);
    expect(page.nodes.find((node) => node.id === other)?.parentId).toBe(ids[0]);
  });
});

describe("a zone or a section moved", () => {
  it("BRD-04: moves everything it holds with it, in one change of the page", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    const before = await readPage(client, board.page.id);
    const moved = await changes(client, board.page.id, [{ op: "move", id: ids[0], x: 100, y: 50 }]);
    expect(moved.status).toBe(200);
    expect(moved.json.data).toMatchObject({ applied: 1, revision: before.revision + 1 });
    const after = await readPage(client, board.page.id);
    for (const [level, id] of ids.entries()) {
      expect(after.nodes.find((node) => node.id === id)).toMatchObject({
        x: level * 10 + 100,
        y: level * 10 + 50,
        w: 1000 - level * 20,
      });
    }
    const recorded = await db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.targetId, board.page.id));
    expect(recorded.filter((row) => String(row.action) === "page.changed")).toHaveLength(2);
  });

  it("BRD-04: a section moved takes what it holds, and leaves what holds it", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    await changes(client, board.page.id, [{ op: "move", id: ids[2], x: 520, y: 320 }]);
    const page = await readPage(client, board.page.id);
    const at = (id: string | undefined) => {
      const node = page.nodes.find((row) => row.id === id);
      return [node?.x, node?.y];
    };
    expect(ids.map(at)).toEqual([
      [0, 0],
      [10, 10],
      [520, 320],
      [530, 330],
      [540, 340],
    ]);
  });

  it("BRD-03: a container takes the kind of its place: a section leaving its zone for the page becomes the ground there, and a zone moved into a section becomes its section", async () => {
    const { client, board } = await pomelo();
    const lone = crypto.randomUUID();
    const inside = crypto.randomUUID();
    const made = await changes(client, board.page.id, [
      { op: "create", id: lone, kind: "section", parentId: null, name: "Seule", ...box },
      { op: "create", id: inside, kind: "section", parentId: lone, name: "Dedans", ...box },
    ]);
    expect(made.json.data).toMatchObject({ applied: 2, skipped: [] });
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    const out = await changes(client, board.page.id, [
      { op: "reparent", id: ids[1], parentId: null, x: 3000, y: 0 },
    ]);
    expect(out.json.data).toMatchObject({ applied: 1, skipped: [] });
    const page = await readPage(client, board.page.id);
    const placed = (id: string | undefined, from = page) => {
      const node = from.nodes.find((one) => one.id === id);
      return [node?.kind, node?.parentId ?? null, node?.depth];
    };
    // A section an agent writes on the page stays one, at the first level; one moved there is the
    // ground, a zone, and what it holds stands one level up.
    expect([lone, inside, ids[1], ids[2], ids[4]].map((id) => placed(id))).toEqual([
      ["section", null, 1],
      ["section", lone, 2],
      ["zone", null, 0],
      ["section", ids[1], 1],
      ["section", ids[3], 3],
    ]);
    // The zone it left, moved into a section, is that section's from now on.
    const into = await changes(client, board.page.id, [
      { op: "reparent", id: ids[0], parentId: inside, x: 10, y: 10 },
    ]);
    expect(into.json.data).toMatchObject({ applied: 1, skipped: [] });
    const after = await readPage(client, board.page.id);
    expect(placed(ids[0], after)).toEqual(["section", inside, 3]);
  });

  it("BRD-04: a batch asked to take the `drawings` moves with a section those lying entirely inside it as the batch found them, once each, two sections swapped keeping their own", async () => {
    const { client, board } = await pomelo();
    const [left, right, inner, note, back, out, astride, other, named] = Array.from(
      { length: 9 },
      () => crypto.randomUUID(),
    );
    const object = (id: string | undefined, x: number, y: number, more: object = {}) => ({
      op: "create",
      id,
      kind: "object",
      object: { kind: "note", text: "x" },
      x,
      y,
      w: 100,
      h: 40,
      ...more,
    });
    const arrow = (dx: number) => ({
      object: {
        kind: "arrow",
        points: [
          { x: 0, y: 0 },
          { x: dx, y: 10 },
        ],
        fromId: null,
        toId: null,
      },
      w: Math.abs(dx),
      h: 10,
    });
    const frame = (id: string | undefined, x: number, more: object = {}) => ({
      op: "create",
      id,
      kind: "zone",
      x,
      y: 0,
      w: 1000,
      h: 800,
      ...more,
    });
    await changes(client, board.page.id, [
      frame(left, 0),
      frame(right, 2000),
      frame(inner, 100, { kind: "section", parentId: left, y: 100, w: 400, h: 400 }),
      object(note, 150, 150),
      // Drawn leftwards from inside: its box is its points', not what lies right of its start.
      object(back, 950, 300, arrow(-300)),
      object(out, 100, 600, arrow(-300)),
      object(astride, 950, 700),
      object(other, 2100, 100),
      object(named, 600, 100),
    ]);
    const at = async () => {
      const { nodes } = await readPage(client, board.page.id);
      return (id: string | undefined) => {
        const node = nodes.find((row) => row.id === id);
        return [node?.x, node?.y];
      };
    };
    // By hand, a drawing stays where it is.
    await changes(client, board.page.id, [{ op: "move", id: left, x: 0, y: 10 }]);
    expect((await at())(note)).toEqual([150, 150]);
    await changes(client, board.page.id, [{ op: "move", id: left, x: 0, y: 0 }]);
    const swapped = await changes(
      client,
      board.page.id,
      [
        { op: "move", id: named, x: 5000, y: 5000 },
        { op: "move", id: left, x: 2000, y: 0 },
        { op: "move", id: right, x: 0, y: 0 },
      ],
      { drawings: true },
    );
    expect(swapped.json.data.applied).toBe(3);
    const now = await at();
    expect([note, back, out, astride, other, named].map(now)).toEqual([
      [2150, 150],
      [2950, 300],
      [100, 600],
      [950, 700],
      [100, 100],
      // Placed by the batch itself: it stands where it was asked.
      [5000, 5000],
    ]);
    // Dropped onto the page, a section takes them too.
    await changes(
      client,
      board.page.id,
      [{ op: "reparent", id: inner, parentId: null, x: 100, y: 2000 }],
      { drawings: true },
    );
    expect((await at())(note)).toEqual([150, 2050]);
  });

  it("BRD-04: a malformed batch moves nothing: one transaction", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    // A zone sits on the page: one with a parent is no state of the page, a malformed batch.
    const failed = await changes(client, board.page.id, [
      { op: "move", id: ids[0], x: 400, y: 400 },
      { op: "create", id: crypto.randomUUID(), kind: "zone", parentId: ids[1], ...box },
    ]);
    expect(failed.status).toBe(400);
    expect(failed.json.code).toBe("NODE_PARENT_INVALID");
    const page = await readPage(client, board.page.id);
    expect(page.nodes.map((node) => [node.x, node.y]).sort()).toEqual(
      ids.map((_, level) => [level * 10, level * 10]).sort(),
    );
  });
});

/** A person with a role in the owner's organization, signed in with it active. */
async function memberAs(organizationId: string, role: "editor" | "commenter" | "viewer") {
  const email = `${role}@test.dev`;
  const person = await insertTestUser({ email });
  await addTestMember(organizationId, person.id, role);
  const client = await signedIn(app, email);
  await client.call("/api/auth/organization/set-active", { organizationId });
  return client;
}

/** Shares `target` with Camille, who accepts and comes in as a guest. */
async function guestOn(owner: RealAuthClient, target: { kind: "project" | "board"; id: string }) {
  const shared = await owner.call("/api/v1/shares", {
    target,
    email: "camille@test.dev",
    access: "comment",
  });
  expect(shared.status).toBe(201);
  const camille = await signedIn(app, "camille@test.dev");
  const [pending] = await db.select().from(invitation).where(eq(invitation.role, "guest"));
  await camille.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });
  return camille;
}

function makeBoard(client: RealAuthClient, projectId: string, name: string) {
  return client.call<Answer<Board>>(`/api/v1/projects/${projectId}/boards`, { name });
}

function listBoards(client: RealAuthClient, projectId: string, q?: string) {
  const query = q === undefined ? "" : `?q=${encodeURIComponent(q)}`;
  return client.call<Answer<Card[]>>(`/api/v1/projects/${projectId}/boards${query}`);
}

function readBoard(client: RealAuthClient, id: string) {
  return client.call<Answer<Board>>(`/api/v1/boards/${id}`);
}

const DELETE = { method: "DELETE" } as const;

describe("a project's boards", () => {
  it("PRJ-04, BRD-01: a board made in the project opens empty on its first page", async () => {
    const { client, board } = await pomelo();
    expect(board).toMatchObject({ name: "Maquettes app", myAccess: "edit", revision: 1 });
    expect(board.pages).toHaveLength(1);
    expect(board.page).toMatchObject({ position: 0, nodes: [], screens: [] });
    expect((await readBoard(client, board.id)).json.data.page.id).toBe(board.page.id);
    const [audit] = await db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.targetId, board.id));
    expect(String(audit?.action)).toBe("board.created");
  });

  it("a board read again with the seal of what is held answers 304 with no body, and whole once anything it says changed", async () => {
    const { client, board } = await pomelo();
    const first = await readBoard(client, board.id);
    // The answer's tag is its seal, a validator of its body: the revision stays in the body.
    expect(first.headers.get("etag")).toBe(`"${first.json.data.seal}"`);
    expect(first.json.data.revision).toBe(1);
    const held = { "if-none-match": `"${first.json.data.seal}"` };
    const same = await client.call<Answer<Board> | null>(
      `/api/v1/boards/${board.id}`,
      undefined,
      held,
    );
    expect([same.status, same.json, same.headers.get("etag")]).toEqual([
      304,
      null,
      `"${first.json.data.seal}"`,
    ]);
    expect(same.headers.get("cache-control")).toBe("private, no-store");
    // Among several tags, and weak as a cache may send it back.
    const listed = { "if-none-match": `"other", W/"${first.json.data.seal}"` };
    expect((await client.call(`/api/v1/boards/${board.id}`, undefined, listed)).status).toBe(304);
    // Another seal, and no seal, read the board whole.
    const other = await client.call<Answer<Board>>(`/api/v1/boards/${board.id}`, undefined, {
      "if-none-match": '"another"',
    });
    expect([other.status, other.json.data.seal]).toEqual([200, first.json.data.seal]);
    // A change of its page, which the board's own revision never says: the seal held no longer
    // names the answer.
    const written = await changes(client, board.page.id, [
      { op: "create", id: crypto.randomUUID(), kind: "zone", parentId: null, name: "Zone", ...box },
    ]);
    expect(written.status).toBe(200);
    const changed = await client.call<Answer<Board>>(`/api/v1/boards/${board.id}`, undefined, held);
    expect(changed.status).toBe(200);
    expect(changed.json.data.revision).toBe(1);
    expect(changed.json.data.seal).not.toBe(first.json.data.seal);
    expect(changed.json.data.page.nodes).toHaveLength(1);
  });

  it("a board read again after a change, by a client that takes a delta, answers what changed alone: laid over the answer held, it is the answer whole", async () => {
    forgetSealedAnswers();
    const { client, board } = await pomelo();
    const path = `/api/v1/boards/${board.id}`;
    // A page heavy enough for a delta to be worth a second form: lighter answers are sent whole.
    const ids = Array.from({ length: 300 }, () => crypto.randomUUID());
    const filled = await changes(
      client,
      board.page.id,
      ids.map((id, n) => ({
        op: "create",
        id,
        kind: "zone",
        parentId: null,
        name: `Zone ${n}`,
        x: n * 1100,
        y: 0,
        w: 1000,
        h: 800,
      })),
    );
    expect(filled.status).toBe(200);
    const first = await readBoard(client, board.id);
    expect(JSON.stringify(first.json).length).toBeGreaterThan(32 * 1024);
    const held = { "if-none-match": `"${first.json.data.seal}"`, "a-im": "rows" };
    // Nothing changed: no body at all, delta or not.
    expect((await client.call(path, undefined, held)).status).toBe(304);

    // One zone moved, one made: the answer names those two rows, the revisions, and nothing else.
    const made = crypto.randomUUID();
    await changes(client, board.page.id, [
      { op: "move", id: ids[3], x: 5, y: 900 },
      { op: "create", id: made, kind: "zone", parentId: null, name: "Nouvelle", ...box },
    ]);
    const changed = await client.call<RowsDelta>(path, undefined, held);
    const whole = await readBoard(client, board.id);
    expect([changed.status, changed.headers.get("im"), changed.headers.get("delta-base")]).toEqual([
      226,
      "rows",
      `"${first.json.data.seal}"`,
    ]);
    expect(changed.headers.get("etag")).toBe(`"${whole.json.data.seal}"`);
    expect(changed.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.stringify(changed.json).length * 20).toBeLessThan(
      JSON.stringify(whole.json).length,
    );
    // Laid over the answer held, it is the whole answer, member for member and in its order: what
    // the new seal is read from.
    const rebuilt = rowsPatch(first.json, changed.json) as Answer<Board>;
    expect(JSON.stringify(rebuilt)).toBe(JSON.stringify(whole.json));
    const { seal, ...said } = rebuilt.data;
    expect(createHash("sha256").update(JSON.stringify(said)).digest("base64url").slice(0, 22)).toBe(
      seal,
    );
    const nodes = rebuilt.data.page.nodes as unknown as { id: string; x: number; y: number }[];
    expect(nodes).toHaveLength(ids.length + 1);
    expect(nodes.find((node) => node.id === ids[3])).toMatchObject({ x: 5, y: 900 });
    expect(nodes.some((node) => node.id === made)).toBe(true);

    // And again from the answer rebuilt: each delta is read against the one before it.
    await changes(client, board.page.id, [{ op: "move", id: ids[7], x: 9, y: 1800 }]);
    const again = await client.call<RowsDelta>(path, undefined, {
      "if-none-match": `"${whole.json.data.seal}"`,
      "a-im": "rows",
    });
    expect([again.status, again.headers.get("delta-base")]).toEqual([
      226,
      `"${whole.json.data.seal}"`,
    ]);
    const latest = await readBoard(client, board.id);
    expect(JSON.stringify(rowsPatch(rebuilt, again.json))).toBe(JSON.stringify(latest.json));

    // A client that takes no delta reads the whole, as before; so does one whose answer is no
    // longer held here (another process, a restart).
    const plain = await client.call<Answer<Board>>(path, undefined, {
      "if-none-match": held["if-none-match"],
    });
    expect([plain.status, plain.json.data.seal]).toEqual([200, latest.json.data.seal]);
    forgetSealedAnswers();
    expect((await client.call(path, undefined, held)).status).toBe(200);
  });

  it("PRJ-04: a project with no board lists none, and refuses a name under two characters", async () => {
    const { client, projectId } = await pomelo();
    await client.send(
      `/api/v1/boards/${(await listBoards(client, projectId)).json.data[0]?.id}`,
      DELETE,
    );
    expect((await listBoards(client, projectId)).json.data).toEqual([]);
    const refused = await makeBoard(client, projectId, "M");
    expect(refused.status).toBe(400);
    expect(refused.json.code).toBe("VALIDATION_ERROR");
  });

  it("PRJ-05: the boards whose name holds the words remain, none when nothing matches", async () => {
    const { client, projectId, board } = await pomelo();
    for (const name of ["Parcours d'inscription", "Site vitrine", "Explorations"]) {
      await makeBoard(client, projectId, name);
    }
    const names = async (q: string) =>
      (await listBoards(client, projectId, q)).json.data.map((card) => card.name);
    // The last made first, then a board changed since before them all.
    const made = ["Explorations", "Site vitrine", "Parcours d'inscription"];
    expect(await names("")).toEqual([...made, "Maquettes app"]);
    await changes(client, board.page.id, nested().create);
    expect(await names("")).toEqual(["Maquettes app", ...made]);
    expect(await names("  vitrine site ")).toEqual(["Site vitrine"]);
    expect(await names("MAQUETTE")).toEqual(["Maquettes app"]);
    expect(await names("rien")).toEqual([]);
  });

  it("BRD-45: a search finds the organization's boards by name whatever their project, an accent read as its letter, never an archived one nor one the caller may not open", async () => {
    const { client, projectId, board } = await pomelo();
    const dovetail = await client.call<Answer<{ id: string }>>("/api/v1/projects", {
      name: "Dovetail",
      logo: { color: "#3d7a5f" },
    });
    const other = dovetail.json.data.id;
    const maquettes = (await makeBoard(client, other, "Mâquettes web")).json.data;
    const gone = (await makeBoard(client, other, "Maquettes jetées")).json.data;
    await makeBoard(client, projectId, "Site vitrine");
    // In the archives: no longer a board anyone opens.
    await db.update(boards).set({ archivedAt: new Date() }).where(eq(boards.id, gone.id));
    const found = async (who: RealAuthClient, q: string) => {
      const answer = await who.call<Answer<{ id: string; name: string; projectId: string }[]>>(
        `/api/v1/boards?q=${encodeURIComponent(q)}`,
      );
      expect(answer.status).toBe(200);
      return answer.json.data;
    };
    expect(await found(client, "maquette")).toEqual([
      { id: board.id, name: "Maquettes app", projectId },
      { id: maquettes.id, name: "Mâquettes web", projectId: other },
    ]);
    expect((await found(client, " web MAQ ")).map((one) => one.name)).toEqual(["Mâquettes web"]);
    expect(await found(client, "rien")).toEqual([]);
    expect((await client.call("/api/v1/boards?q=")).status).toBe(400);
    // A guest on one board finds that one alone, whatever else is named alike.
    const camille = await guestOn(client, { kind: "board", id: maquettes.id });
    expect((await found(camille, "maquette")).map((one) => one.name)).toEqual(["Mâquettes web"]);
  });

  it("BRD-49: the recent boards are every project's the caller may open, the last changed first, never an archived one", async () => {
    const { client, projectId, board } = await pomelo();
    const dovetail = await client.call<Answer<{ id: string }>>("/api/v1/projects", {
      name: "Dovetail",
      logo: { color: "#3d7a5f" },
    });
    const other = dovetail.json.data.id;
    const web = (await makeBoard(client, other, "Maquettes web")).json.data;
    const gone = (await makeBoard(client, other, "Maquettes jetées")).json.data;
    const site = (await makeBoard(client, projectId, "Site vitrine")).json.data;
    // Their last changes, an hour apart: the site the latest, the first board the oldest.
    const at = (hours: number) => new Date(Date.now() - hours * 3_600_000);
    await db
      .update(boards)
      .set({ lastChangedAt: at(3) })
      .where(eq(boards.id, board.id));
    await db
      .update(boards)
      .set({ lastChangedAt: at(2) })
      .where(eq(boards.id, web.id));
    await db
      .update(boards)
      .set({ lastChangedAt: at(1) })
      .where(eq(boards.id, site.id));
    await db.update(boards).set({ archivedAt: new Date() }).where(eq(boards.id, gone.id));
    const recent = async (who: RealAuthClient) => {
      const answer =
        await who.call<
          Answer<{ id: string; projectId: string; projectName: string; myAccess: string }[]>
        >("/api/v1/recent-boards");
      expect(answer.status).toBe(200);
      return answer.json.data;
    };
    expect(
      (await recent(client)).map((card) => [card.id, card.projectId, card.projectName]),
    ).toEqual([
      [site.id, projectId, "Pomelo"],
      [web.id, other, "Dovetail"],
      [board.id, projectId, "Pomelo"],
    ]);
    // A guest on one board sees that one alone.
    const camille = await guestOn(client, { kind: "board", id: web.id });
    expect((await recent(camille)).map((card) => [card.id, card.myAccess])).toEqual([
      [web.id, "comment"],
    ]);
  });

  it("PRJ-08: each card shows its pages, its screens, its last change and its people", async () => {
    const { client, projectId, board, organizationId } = await pomelo();
    await memberAs(organizationId, "editor");
    await client.call(`/api/v1/boards/${board.id}/pages`, { name: "Onboarding", position: 1 });
    const [card] = (await listBoards(client, projectId)).json.data;
    expect(card).toMatchObject({
      id: board.id,
      figures: { pages: 2, screens: 0, people: 2 },
      myAccess: "edit",
    });
    expect(Date.parse(card?.lastChangedAt ?? "")).toBeGreaterThan(Date.now() - 60_000);
    const project = await client.call<Answer<{ figures: { boards: number } }>>(
      `/api/v1/projects/${projectId}`,
    );
    expect(project.json.data.figures.boards).toBe(1);
  });

  it("PRJ-07: a guest of one board lists that board alone, and makes none", async () => {
    const { client, projectId, board } = await pomelo();
    await makeBoard(client, projectId, "Site vitrine");
    const camille = await guestOn(client, { kind: "board", id: board.id });
    const listed = await listBoards(camille, projectId);
    expect(listed.json.data.map((card) => [card.name, card.myAccess])).toEqual([
      ["Maquettes app", "comment"],
    ]);
    expect((await readBoard(camille, board.id)).json.data.myAccess).toBe("comment");
    expect((await makeBoard(camille, projectId, "Mien")).status).toBe(403);
  });

  it("PRJ-06: a viewer or a commenter makes no board", async () => {
    const { projectId, organizationId } = await pomelo();
    for (const role of ["viewer", "commenter"] as const) {
      const person = await memberAs(organizationId, role);
      expect((await makeBoard(person, projectId, "Autre")).status).toBe(403);
    }
    expect(await db.select().from(boards)).toHaveLength(1);
  });
});

describe("a board's card", () => {
  it("PRJ-08: counts the members, the project's guests and that board's own, not another board's", async () => {
    const { client, projectId, board } = await pomelo();
    const other = (await makeBoard(client, projectId, "Site vitrine")).json.data;
    await guestOn(client, { kind: "board", id: board.id });
    const cards = (await listBoards(client, projectId)).json.data;
    const people = Object.fromEntries(cards.map((card) => [card.id, card.figures.people]));
    expect([people[board.id], people[other.id]]).toEqual([2, 1]);
  });

  it("PRJ-08: previews its first page's live nodes, framed by their bounds", async () => {
    const { client, projectId, board } = await pomelo();
    const { ids, create } = nested();
    const note = crypto.randomUUID();
    await changes(client, board.page.id, [
      ...create.map((change) => ({ ...change, x: change.x + 100, y: change.y + 50 })),
      {
        op: "create",
        id: note,
        kind: "object",
        object: { kind: "note", text: "x" },
        x: 1200,
        y: 50,
        w: 100,
        h: 100,
      },
    ]);
    await client.send(`/api/v1/nodes/${ids[3]}`, DELETE);
    const [card] = (await listBoards(client, projectId)).json.data;
    expect(card?.preview).toMatchObject({ w: 1200, h: 800 });
    expect(card?.preview.nodes.map((node) => [node.id, node.x, node.y]).sort()).toEqual(
      [
        [ids[0] as string, 0, 0],
        [ids[1] as string, 10, 10],
        [ids[2] as string, 20, 20],
        [note, 1100, 0],
      ].sort(),
    );
    const empty = (await makeBoard(client, projectId, "Vide")).json.data;
    const cards = (await listBoards(client, projectId)).json.data;
    expect(cards.find((row) => row.id === empty.id)?.preview).toEqual({ w: 0, h: 0, nodes: [] });
  });
});

describe("a board's card, at size", () => {
  it("PRJ-08: previews 200 nodes of a first page at most, read in the list's own statements", async () => {
    const { client, projectId, board, organizationId } = await pomelo();
    await db.insert(boardNodes).values(
      Array.from({ length: BOARD_LIMITS.previewNodes + 50 }, (_, i) => ({
        organizationId,
        pageId: board.page.id,
        kind: "zone" as const,
        depth: 0,
        x: i * 10,
        y: 0,
        w: 10,
        h: 10,
      })),
    );
    const [card] = (await listBoards(client, projectId)).json.data;
    expect(card?.preview.nodes).toHaveLength(BOARD_LIMITS.previewNodes);
    const one = await countStatements(() => listBoards(client, projectId));
    for (const name of ["Site vitrine", "Explorations", "Parcours", "Archives"]) {
      await makeBoard(client, projectId, name);
    }
    expect(await countStatements(() => listBoards(client, projectId))).toBe(one);
  });

  /**
   * Thirty organizations of three nodes, then the statistics read: the planner takes any organization
   * for three nodes, one filled since included, and compares its nodes with one another in a join.
   */
  async function youngStatistics() {
    const { id: userId } = await insertTestUser();
    for (let i = 0; i < 30; i += 1) {
      const { id } = await insertTestOrganization(userId);
      const on = { organizationId: id };
      const [project] = await db
        .insert(projects)
        .values({ ...on, name: "P", logoColor: "#112233" })
        .returning();
      const [other] = await db
        .insert(boards)
        .values({ ...on, projectId: project?.id as string, name: "B" })
        .returning();
      const [page] = await db
        .insert(boardPages)
        .values({ ...on, boardId: other?.id as string, name: "Page 1", position: 0 })
        .returning();
      await fill(id, [page?.id as string], { zones: 3, archived: 0, nested: false });
    }
    await db.execute(sql`analyze ${boardNodes}`);
  }

  /** Zones on each page, the last of them archived, nine sections in each when `nested`, one in the other. */
  async function fill(
    organizationId: string,
    pages: string[],
    { zones, archived, nested }: { zones: number; archived: number; nested: boolean },
  ) {
    await db.transaction(async (tx) => {
      // The keys' own look-ups are planned from the same statistics, and are not what is judged here.
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`
        with recursive node as (
          select gen_random_uuid() id, null::uuid parent, 0 depth, ${boardPages.id} page, n
            from ${boardPages}, generate_series(1, ${zones}::int) n
            where ${inArray(boardPages.id, pages)}
          union all
          select gen_random_uuid(), node.id, depth + 1, page, n from node,
            generate_series(1, case when not ${nested} then 0 when depth = 0 then 3 when depth < 3 then 1 else 0 end)
        )
        insert into ${boardNodes}
          (id, organization_id, page_id, kind, parent_id, depth, x, y, w, h, archived_at)
        select id, ${organizationId}::uuid, page,
          (case depth when 0 then 'zone' else 'section' end)::board_node_kind, parent, depth, n, 0, 10, 10,
          case when depth = 0 and n > ${zones - archived} then now() end
        from node`);
    });
  }

  it("PRJ-08: previews a page filled since the table's statistics were read, small organizations beside it", async () => {
    const { client, projectId, board, organizationId } = await pomelo();
    await youngStatistics();
    // A join a level went through these 600 cubed, a minute, past the runner's own limit.
    await fill(organizationId, [board.page.id], { zones: 600, archived: 0, nested: false });
    const [card] = (await listBoards(client, projectId)).json.data;
    expect(card?.preview.nodes).toHaveLength(BOARD_LIMITS.previewNodes);
  });

  it("PRJ-08: previews large boards filled since, most of what they hold archived", async () => {
    const { client, projectId, board, organizationId } = await pomelo();
    const pages = [board.page.id];
    for (let i = 1; i < 8; i += 1) {
      const made = await client.call<Answer<Board>>(`/api/v1/projects/${projectId}/boards`, {
        name: `Tableau ${i}`,
      });
      pages.push(made.json.data.page.id);
    }
    await youngStatistics();
    // Each of the 32,000 sections was compared with each one hidden above it.
    await fill(organizationId, pages, { zones: 400, archived: 390, nested: true });
    const cards = (await listBoards(client, projectId)).json.data;
    expect(cards.map((card) => card.preview.nodes.length)).toEqual(pages.map(() => 100));
  });
});

describe("a board's pages", () => {
  it("BRD-02: a page added, renamed and moved shows to every person on the board", async () => {
    const { client, board, organizationId } = await pomelo();
    const added = await client.call<Answer<Page>>(`/api/v1/boards/${board.id}/pages`, {
      name: "Onboarding",
      position: 0,
    });
    expect(added.status).toBe(201);
    expect(added.json.data).toMatchObject({ name: "Onboarding", position: 0, nodes: [] });
    const renamed = await client.patch<Answer<Page>>(
      `/api/v1/pages/${added.json.data.id}`,
      { name: "Inscription" },
      1,
    );
    expect(renamed.json.data).toMatchObject({ name: "Inscription", revision: 2 });
    const moved = await client.patch<Answer<Page>>(
      `/api/v1/pages/${board.page.id}`,
      { position: 0 },
      1,
    );
    expect(moved.json.data.position).toBe(0);
    const jerome = await memberAs(organizationId, "viewer");
    const seen = await readBoard(jerome, board.id);
    expect(seen.json.data.pages.map((page) => [page.name, page.position])).toEqual([
      ["Page 1", 0],
      ["Inscription", 1],
    ]);
    const actions = (await db.select({ action: auditLog.action }).from(auditLog)).map((row) =>
      String(row.action),
    );
    expect(actions).toEqual(expect.arrayContaining(["page.created", "page.renamed", "page.moved"]));
  });

  it("BRD-02: a rename on a page changed since is refused 412", async () => {
    const { client, board } = await pomelo();
    await client.patch(`/api/v1/pages/${board.page.id}`, { name: "Accueil" }, 1);
    const stale = await client.patch<Answer<Page>>(
      `/api/v1/pages/${board.page.id}`,
      { name: "Autre" },
      1,
    );
    expect(stale.status).toBe(412);
  });

  it("a board keeps one page at least; a page deleted waits in the archives and comes back last", async () => {
    const { client, board } = await pomelo();
    const last = await client.send(`/api/v1/pages/${board.page.id}`, DELETE);
    expect(last.status).toBe(400);
    expect(((await last.json()) as { code: string }).code).toBe("PAGE_IS_LAST");
    const second = await client.call<Answer<Page>>(`/api/v1/boards/${board.id}/pages`, {
      name: "Onboarding",
      position: 0,
    });
    expect((await client.send(`/api/v1/pages/${second.json.data.id}`, DELETE)).status).toBe(204);
    const left = (await readBoard(client, board.id)).json.data.pages;
    expect(left.map((page) => [page.id, page.position])).toEqual([[board.page.id, 0]]);
    expect((await client.call(`/api/v1/pages/${second.json.data.id}`)).status).toBe(404);
    const [entry] = await db.select().from(archiveEntries).where(eq(archiveEntries.kind, "page"));
    expect(entry).toMatchObject({ label: "Onboarding", placeName: "Maquettes app" });
    expect((await client.call(`/api/v1/archives/${entry?.id}/restore`, {})).status).toBe(200);
    const back = (await readBoard(client, board.id)).json.data.pages;
    expect(back.map((page) => page.name)).toEqual(["Page 1", "Onboarding"]);
  });
});

describe("a board's background", () => {
  it("BRD-42: a board has the page's own background until who may edit it gives it another, which its public link shows too", async () => {
    const { client, board } = await pomelo();
    expect(board.background).toBeNull();
    const dark = await client.patch<Answer<Board>>(
      `/api/v1/boards/${board.id}`,
      { background: "#0f172a" },
      1,
    );
    expect(dark.json.data).toMatchObject({ background: "#0f172a", name: "Maquettes app" });
    // A name changed alone leaves the background as it is, and the other way round.
    const renamed = await client.patch<Answer<Board>>(
      `/api/v1/boards/${board.id}`,
      { name: "Maquettes v2" },
      dark.json.data.revision,
    );
    expect(renamed.json.data).toMatchObject({ background: "#0f172a", name: "Maquettes v2" });
    const link = await client.call<Answer<{ token: string }>>(
      `/api/v1/boards/${board.id}/public-link`,
      { enabled: true },
      {},
      "PUT",
    );
    const shown = await new RealAuthClient(app).call<Answer<{ background: string | null }>>(
      `/api/v1/public/board?token=${link.json.data.token}`,
    );
    expect(shown.json.data.background).toBe("#0f172a");
    const back = await client.patch<Answer<Board>>(
      `/api/v1/boards/${board.id}`,
      { background: null },
      renamed.json.data.revision,
    );
    expect(back.json.data.background).toBeNull();
    // Not a colour, or nothing to change: a malformed request.
    for (const body of [{ background: "navy" }, {}]) {
      const refused = await client.patch(
        `/api/v1/boards/${board.id}`,
        body,
        back.json.data.revision,
      );
      expect(refused.status).toBe(400);
    }
  });
});

describe("a board's public link", () => {
  it("BRD-41: private until its link is made; whoever holds it reads the board and nothing else; taken back, it is dead for good", async () => {
    const { client, board } = await pomelo();
    const { create } = nested();
    await changes(client, board.page.id, create);
    const path = `/api/v1/boards/${board.id}/public-link`;
    const set = async (enabled: boolean) =>
      (await client.call<Answer<{ token: string | null }>>(path, { enabled }, {}, "PUT")).json.data
        .token;
    expect((await client.call<Answer<{ token: string | null }>>(path)).json.data).toEqual({
      token: null,
    });
    const token = await set(true);
    expect(token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    // Turned on twice, it is the same link: whoever holds it keeps it.
    expect(await set(true)).toBe(token);

    const visitor = new RealAuthClient(app);
    const read = await visitor.call<
      Answer<{ name: string; pages: { name: string }[]; page: Page }>
    >(`/api/v1/public/board?token=${token}`);
    expect(read.status).toBe(200);
    expect(Object.keys(read.json.data).sort()).toEqual([
      "background",
      "flows",
      "name",
      "page",
      "pages",
      "prototype",
    ]);
    expect(read.json.data).toMatchObject({ name: "Maquettes app", pages: [{ name: "Page 1" }] });
    expect(read.json.data.page.nodes).toHaveLength(5);
    // A visitor writes nothing, and the board's own id is no link.
    expect((await visitor.call(path, { enabled: false }, {}, "PUT")).status).toBe(401);
    for (const wrong of [board.id, "x".repeat(40)])
      expect((await visitor.call(`/api/v1/public/board?token=${wrong}`)).status).toBe(404);

    expect(await set(false)).toBeNull();
    expect((await visitor.call(`/api/v1/public/board?token=${token}`)).status).toBe(404);
    // Made again, it is another link: the one taken back opens nothing ever again.
    const anew = await set(true);
    expect(anew).not.toBe(token);
    expect((await visitor.call(`/api/v1/public/board?token=${token}`)).status).toBe(404);
    expect((await visitor.call(`/api/v1/public/board?token=${anew}`)).status).toBe(200);
    // An archived board's link opens nothing.
    expect((await client.send(`/api/v1/boards/${board.id}`, { method: "DELETE" })).status).toBe(
      204,
    );
    expect((await visitor.call(`/api/v1/public/board?token=${anew}`)).status).toBe(404);
  });

  it("BRD-41: the address opens nothing while the board's project is archived, and opens again once it is restored", async () => {
    const { client, projectId, board } = await pomelo();
    const link = await client.call<Answer<{ token: string }>>(
      `/api/v1/boards/${board.id}/public-link`,
      { enabled: true },
      {},
      "PUT",
    );
    const visitor = new RealAuthClient(app);
    const read = () =>
      visitor.call<{ code?: string }>(`/api/v1/public/board?token=${link.json.data.token}`);
    expect((await read()).status).toBe(200);
    expect((await client.send(`/api/v1/projects/${projectId}`, { method: "DELETE" })).status).toBe(
      204,
    );
    const refused = await read();
    expect(refused.status).toBe(404);
    expect(refused.json.code).toBe("BOARD_NOT_FOUND");
    const [entry] = (await client.call<Answer<{ id: string }[]>>("/api/v1/archives")).json.data;
    expect((await client.call(`/api/v1/archives/${entry?.id}/restore`, {})).status).toBe(200);
    expect((await read()).status).toBe(200);
  });
});

describe("a page's arrangement", () => {
  it("BRD-39: an object keeps the look it is given, a line's width and dashes, a fill, a text's size, an arrow with no head", async () => {
    const { client, board } = await pomelo();
    const [shape, arrow, note] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const drawn = {
      [shape]: { kind: "shape", shape: "diamond", fill: "#ffb224", width: 4, dash: "dashed" },
      [arrow]: {
        kind: "arrow",
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        fromId: null,
        toId: null,
        head: "none",
        width: 2,
      },
      [note]: { kind: "note", text: "Titre", size: 36 },
    };
    const made = await changes(
      client,
      board.page.id,
      Object.entries(drawn).map(([id, object]) => ({
        op: "create",
        id,
        kind: "object",
        object,
        ...box,
      })),
    );
    expect(made.json.data).toMatchObject({ applied: 3, skipped: [] });
    const page = await readPage(client, board.page.id);
    for (const [id, object] of Object.entries(drawn))
      expect(page.nodes.find((node) => node.id === id)?.object).toEqual(object);
    // A width, a size or a fill the page does not know is a malformed batch.
    for (const object of [
      { kind: "shape", shape: "ellipse", width: 3 },
      { kind: "note", text: "x", size: 21 },
      { kind: "shape", shape: "ellipse", fill: "orange" },
    ]) {
      const refused = await changes(client, board.page.id, [{ op: "redraw", id: shape, object }]);
      expect(refused.status).toBe(400);
    }
  });

  it("BRD-52: an object keeps its groups, its lock and its layer, and refuses a malformed one", async () => {
    const { client, board } = await pomelo();
    const [shape, note] = [crypto.randomUUID(), crypto.randomUUID()];
    const drawn = {
      [shape]: { kind: "shape", shape: "rectangle", group: ["g1", "g2"], locked: true, layer: 2.5 },
      [note]: { kind: "note", text: "Post-it", group: ["g1"], layer: -1 },
    };
    const made = await changes(
      client,
      board.page.id,
      Object.entries(drawn).map(([id, object]) => ({
        op: "create",
        id,
        kind: "object",
        object,
        ...box,
      })),
    );
    expect(made.json.data).toMatchObject({ applied: 2, skipped: [] });
    const page = await readPage(client, board.page.id);
    for (const [id, object] of Object.entries(drawn))
      expect(page.nodes.find((node) => node.id === id)?.object).toEqual(object);
    for (const object of [
      { kind: "shape", shape: "ellipse", group: [] },
      { kind: "shape", shape: "ellipse", group: ["x".repeat(65)] },
      { kind: "shape", shape: "ellipse", locked: false },
      { kind: "shape", shape: "ellipse", layer: Number.POSITIVE_INFINITY },
    ]) {
      const refused = await changes(client, board.page.id, [{ op: "redraw", id: shape, object }]);
      expect(refused.status).toBe(400);
    }
  });

  describe("BRD-52, 0036: an object redrawn by who does not know every field", () => {
    const line = {
      kind: "arrow",
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
      fromId: null,
      toId: null,
    };
    const bold = [{ from: 3, to: 9, bold: true }];
    const written = {
      note: [
        {
          kind: "note",
          text: "Un titre",
          size: 28,
          angle: 15,
          marks: [{ from: 3, to: 8, bold: true }],
        },
        { kind: "note", text: "Un titre", size: 36 },
        { angle: 15, marks: [{ from: 3, to: 8, bold: true }] },
      ],
      shape: [
        {
          kind: "shape",
          shape: "rectangle",
          angle: -90,
          text: "Un panier",
          marks: bold,
          size: 16,
          font: "code",
          align: "start",
          round: true,
        },
        { kind: "shape", shape: "ellipse", fill: "#ffb224" },
        { angle: -90, text: "Un panier", marks: bold, size: 16, font: "code", align: "start" },
      ],
      arrow: [
        {
          ...line,
          route: "elbow",
          tail: "arrow",
          label: { text: "ou", at: 0.25 },
          head: "none",
        },
        { ...line, dash: "dotted" },
        { route: "elbow", tail: "arrow", label: { text: "ou", at: 0.25 } },
      ],
    } as const;

    async function drawn(object: object) {
      const { client, board } = await pomelo();
      const id = crypto.randomUUID();
      const made = await changes(client, board.page.id, [
        { op: "create", id, kind: "object", object, ...box },
      ]);
      expect(made.json.data).toMatchObject({ applied: 1, skipped: [] });
      const redraw = async (next: object, more: object = {}) => {
        const answer = await changes(client, board.page.id, [
          { op: "redraw", id, object: next, ...more },
        ]);
        expect(answer.status).toBe(200);
        const page = await readPage(client, board.page.id);
        return page.nodes.find((node) => node.id === id)?.object;
      };
      return { redraw };
    }

    for (const [kind, [whole, known, kept]] of Object.entries(written)) {
      it(`a ${kind} keeps them, what the editor knows written as it says, and loses them to \`format: 2\``, async () => {
        const { redraw } = await drawn(whole);
        expect(await redraw(known)).toEqual({ ...known, ...kept });
        expect(await redraw(known, { format: 2 })).toEqual(known);
      });
    }

    it("BRD-65: a line keeps how hard it was pressed, unless its points are no longer the same number", async () => {
      const points = [0, 10, 20].map((x) => ({ x, y: 0 }));
      const pressures = [0.1, 0.62, 1];
      const { redraw } = await drawn({ kind: "draw", points, pressures });
      const wider = { kind: "draw", points: points.map(({ x }) => ({ x: x * 2, y: 0 })), width: 4 };
      expect(await redraw(wider)).toEqual({ ...wider, pressures });
      const other = { ...wider, pressures: [1, 1, 0] };
      expect(await redraw(other)).toEqual(other);
      const shorter = { kind: "draw", points: points.slice(1) };
      expect(await redraw(shorter)).toEqual(shorter);
      expect(await redraw({ ...wider, pressures })).toEqual({ ...wider, pressures });
      // One that says `2` may be older than the field: nothing it could mean takes it away.
      expect(await redraw(wider, { format: 2 })).toEqual({ ...wider, pressures });
    });

    it("a field it does send wins over the stored one, and another kind carries nothing", async () => {
      const { redraw } = await drawn(written.shape[0]);
      expect(
        await redraw({ kind: "shape", shape: "rectangle", angle: 5, text: "Un gros panier" }),
      ).toEqual({
        kind: "shape",
        shape: "rectangle",
        angle: 5,
        text: "Un gros panier",
        // The bold follows its words.
        marks: [{ from: 8, to: 14, bold: true }],
        size: 16,
        font: "code",
        align: "start",
      });
      expect(await redraw({ kind: "note", text: "x" })).toEqual({ kind: "note", text: "x" });
    });

    it("words typed by a tab that knows no mark keep the marks of what stayed, inside the text", async () => {
      const { redraw } = await drawn(written.note[0]);
      const marked = (text: string) => redraw({ kind: "note", text });
      expect(await marked("Voici un titre")).toMatchObject({
        marks: [{ from: 9, to: 14, bold: true }],
      });
      expect(await marked("Voici")).toEqual({ kind: "note", text: "Voici", angle: 15 });
    });
  });

  it("BRD-37: a zone, a section or an object takes a colour of its own, and gives it back for the page's default", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    const shape = crypto.randomUUID();
    const coloured = await changes(client, board.page.id, [
      { op: "recolor", id: ids[0], color: "#e5484d" },
      { op: "recolor", id: ids[1], color: "#12a594" },
      {
        op: "create",
        id: shape,
        kind: "object",
        object: { kind: "shape", shape: "ellipse" },
        color: "#3e63dd",
        ...box,
      },
    ]);
    expect(coloured.json.data).toMatchObject({ applied: 3, skipped: [] });
    const colours = async () => {
      const page = await readPage(client, board.page.id);
      return [ids[0], ids[1], ids[2], shape].map(
        (id) => page.nodes.find((node) => node.id === id)?.color,
      );
    };
    expect(await colours()).toEqual(["#e5484d", "#12a594", null, "#3e63dd"]);
    await changes(client, board.page.id, [{ op: "recolor", id: ids[0], color: null }]);
    expect(await colours()).toEqual([null, "#12a594", null, "#3e63dd"]);
    // A colour is six hex digits, lower case, as the app stores every one.
    const refused = await changes(client, board.page.id, [
      { op: "recolor", id: ids[0], color: "red" },
    ]);
    expect(refused.status).toBe(400);
  });

  it("BRD-05: a zone or a section renamed shows its new name; a board renamed too, against its revision", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    await changes(client, board.page.id, [
      { op: "rename", id: ids[0], name: "Inscription" },
      { op: "rename", id: ids[1], name: "Étape 1" },
    ]);
    const page = await readPage(client, board.page.id);
    expect(page.nodes.filter((node) => node.depth < 2).map((node) => node.name)).toEqual([
      "Inscription",
      "Étape 1",
    ]);
    const renamed = await client.patch<Answer<Board>>(
      `/api/v1/boards/${board.id}`,
      { name: "Maquettes v2" },
      1,
    );
    expect(renamed.json.data).toMatchObject({ name: "Maquettes v2", revision: 2 });
    const stale = await client.patch(`/api/v1/boards/${board.id}`, { name: "Autre" }, 1);
    expect(stale.status).toBe(412);
  });

  it("BRD-43: a line drawn freehand is kept with its points and its width, and one past the page's bound is refused", async () => {
    const { client, board } = await pomelo();
    const id = crypto.randomUUID();
    const line = (count: number) => ({
      kind: "draw",
      points: Array.from({ length: count }, (_, i) => ({ x: i, y: Math.sin(i) * 10 })),
      width: 2,
    });
    const made = await changes(client, board.page.id, [
      { op: "create", id, kind: "object", object: line(40), ...box },
    ]);
    expect(made.json.data).toMatchObject({ applied: 1, skipped: [] });
    const page = await readPage(client, board.page.id);
    const kept = page.nodes.find((node) => node.id === id)?.object as
      | { kind: string; width?: number; points?: unknown[] }
      | undefined;
    expect([kept?.kind, kept?.width, kept?.points?.length]).toEqual(["draw", 2, 40]);
    const tooLong = await changes(client, board.page.id, [
      { op: "create", id: crypto.randomUUID(), kind: "object", object: line(1001), ...box },
    ]);
    expect(tooLong.status).toBe(400);
    expect(tooLong.json.code).toBe("VALIDATION_ERROR");
    // BRD-65: how hard each point was pressed, one for each and from 0 to 1.
    for (const pressures of [[0.5], Array(40).fill(1.5), Array(41).fill(0.5)]) {
      const untold = await changes(client, board.page.id, [
        { op: "redraw", id, object: { ...line(40), pressures } },
      ]);
      expect(untold.status).toBe(400);
    }
  });

  it("BRD-06: an arrow, a note and a shape sit on the page or in what they are drawn in; an image names a file sent", async () => {
    const { client, board } = await pomelo();
    const zone = crypto.randomUUID();
    const objects = [
      {
        kind: "arrow",
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
        ],
        fromId: null,
        toId: null,
      },
      { kind: "note", text: "À valider avec Camille" },
      { kind: "shape", shape: "ellipse" },
    ];
    const ids = objects.map(() => crypto.randomUUID());
    const made = await changes(client, board.page.id, [
      { op: "create", id: zone, kind: "zone", ...box },
      ...objects.map((object, i) => ({
        op: "create",
        id: ids[i],
        kind: "object",
        object,
        parentId: zone,
        x: 10,
        y: 10,
        w: 40,
        h: 40,
      })),
    ]);
    expect(made.json.data.applied).toBe(4);
    const page = await readPage(client, board.page.id);
    const drawn = page.nodes.filter((node) => node.kind === "object");
    expect(drawn.map((node) => [node.parentId, node.depth])).toEqual(ids.map(() => [zone, 0]));
    const out = await changes(client, board.page.id, [
      { op: "reparent", id: ids[0], parentId: null, x: 5, y: 6 },
    ]);
    expect(out.json.data.applied).toBe(1);
    const moved = (await readPage(client, board.page.id)).nodes.find((node) => node.id === ids[0]);
    expect(moved).toMatchObject({ parentId: null, depth: 0, x: 5, y: 6 });
    const image = await changes(client, board.page.id, [
      {
        op: "create",
        id: crypto.randomUUID(),
        kind: "object",
        object: { kind: "image", fileKey: "boards/demo/moodboard.png" },
        ...box,
      },
    ]);
    // A key no upload of this board made is passed over: the image is `screens`' upload's alone.
    expect(image.status).toBe(200);
    expect(image.json.data.skipped.map((one) => one.reason)).toEqual(["gone"]);
  });

  it("an object removed is deleted, not archived; DELETE refuses one", async () => {
    const { client, board } = await pomelo();
    const note = crypto.randomUUID();
    await changes(client, board.page.id, [
      { op: "create", id: note, kind: "object", object: { kind: "note", text: "x" }, ...box },
    ]);
    const refused = await client.send(`/api/v1/nodes/${note}`, DELETE);
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { code: string }).code).toBe("NODE_NOT_ARCHIVED");
    await changes(client, board.page.id, [{ op: "remove", id: note }]);
    expect(await db.select().from(boardNodes)).toHaveLength(0);
    expect(await db.select().from(archiveEntries)).toHaveLength(0);
  });

  it("a zone restored comes back in a page revision past the one it left", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    await client.send(`/api/v1/nodes/${ids[0]}`, DELETE);
    const left = (await readPage(client, board.page.id)).revision;
    const [entry] = await db.select().from(archiveEntries);
    expect((await client.call(`/api/v1/archives/${entry?.id}/restore`, {})).status).toBe(200);
    expect((await readPage(client, board.page.id)).revision).toBeGreaterThan(left);
  });

  it("a zone deleted waits in the archives with what it holds, and comes back with it", async () => {
    const { client, board } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    expect((await client.send(`/api/v1/nodes/${ids[0]}`, DELETE)).status).toBe(204);
    expect((await readPage(client, board.page.id)).nodes).toEqual([]);
    const [entry] = await db.select().from(archiveEntries);
    expect(entry).toMatchObject({ kind: "zone", label: "Onboarding" });
    await client.call(`/api/v1/archives/${entry?.id}/restore`, {});
    expect((await readPage(client, board.page.id)).nodes).toHaveLength(5);
  });

  it("BRD-10: a batch built on an older revision is applied, the last write wins, and an archived node is skipped", async () => {
    const { client, board, organizationId } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    const julian = await memberAs(organizationId, "editor");
    // Both read revision 2; Julian archives s4, then Nathaniel's batch names it.
    const first = await changes(julian, board.page.id, [
      { op: "move", id: ids[1], x: 300, y: 300 },
      { op: "remove", id: ids[4] },
    ]);
    expect(first.json.data.revision).toBe(3);
    const second = await changes(client, board.page.id, [
      { op: "move", id: ids[1], x: 200, y: 200 },
      { op: "rename", id: ids[4], name: "Perdue" },
    ]);
    expect(second.status).toBe(200);
    expect(second.json.data).toEqual({
      revision: 4,
      applied: 1,
      skipped: [{ id: ids[4] as string, reason: "gone" }],
    });
    const page = await readPage(client, board.page.id);
    expect(page.nodes.find((node) => node.id === ids[1])).toMatchObject({ x: 200, y: 200 });
    expect(page.nodes.map((node) => node.id)).not.toContain(ids[4]);
  });

  it("BRD-10: a move of a screen that is not there is passed over, never refused", async () => {
    const { client, board } = await pomelo();
    const screen = crypto.randomUUID();
    const moved = await changes(client, board.page.id, [
      { op: "moveScreen", id: screen, x: 10, y: 10 },
    ]);
    expect(moved.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: screen, reason: "gone" }],
    });
  });

  it("BRD-10: a parent on another page is passed over, never refused", async () => {
    const { client, board } = await pomelo();
    const other = await client.call<Answer<Page>>(`/api/v1/boards/${board.id}/pages`, {
      name: "Autre",
      position: 1,
    });
    const zone = crypto.randomUUID();
    await changes(client, other.json.data.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    const section = crypto.randomUUID();
    const passed = await changes(client, board.page.id, [
      { op: "create", id: section, kind: "section", parentId: zone, ...box },
    ]);
    expect(passed.status).toBe(200);
    expect(passed.json.data.skipped).toEqual([{ id: section, reason: "other_page" }]);
  });

  it("BRD-10: two people dropping each section into the other: one batch applied, one change skipped", async () => {
    const { client, board, organizationId } = await pomelo();
    const zone = crypto.randomUUID();
    const [s1, s2] = [crypto.randomUUID(), crypto.randomUUID()];
    await changes(client, board.page.id, [
      { op: "create", id: zone, kind: "zone", ...box },
      { op: "create", id: s1, kind: "section", parentId: zone, ...box },
      { op: "create", id: s2, kind: "section", parentId: zone, ...box },
    ]);
    const julian = await memberAs(organizationId, "editor");
    const answers = await Promise.all([
      changes(client, board.page.id, [{ op: "reparent", id: s1, parentId: s2, x: 0, y: 0 }]),
      changes(julian, board.page.id, [{ op: "reparent", id: s2, parentId: s1, x: 0, y: 0 }]),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    const skipped = answers.flatMap((answer) => answer.json.data.skipped);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.reason).toBe("cycle");
    expect(answers.map((answer) => answer.json.data.applied).sort()).toEqual([0, 1]);
  });

  it("BRD-10: a node whose id is taken, and one past the page's bound, are passed over", async () => {
    const { client, board, organizationId } = await pomelo();
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    const taken = await changes(client, board.page.id, [
      { op: "create", id: zone, kind: "zone", ...box },
    ]);
    expect(taken.json.data.skipped).toEqual([{ id: zone, reason: "exists" }]);
    await db.insert(boardNodes).values(
      Array.from({ length: BOARD_LIMITS.nodesPerPage - 1 }, () => ({
        organizationId,
        pageId: board.page.id,
        kind: "zone" as const,
        depth: 0,
        x: 0,
        y: 0,
        w: 10,
        h: 10,
      })),
    );
    const one = crypto.randomUUID();
    const full = await changes(client, board.page.id, [
      { op: "create", id: one, kind: "zone", ...box },
    ]);
    expect(full.json.data.skipped).toEqual([{ id: one, reason: "page_full" }]);
  });

  it("BRD-09: a viewer and a commenter read the board and its page, and arrange nothing", async () => {
    const { board, organizationId } = await pomelo();
    for (const role of ["viewer", "commenter"] as const) {
      const person = await memberAs(organizationId, role);
      const read = await readBoard(person, board.id);
      expect(read.json.data.myAccess).toBe(role === "viewer" ? "view" : "comment");
      const refused = await changes(person, board.page.id, [
        { op: "create", id: crypto.randomUUID(), kind: "zone", ...box },
      ]);
      expect(refused.status).toBe(403);
      expect(
        (await person.call(`/api/v1/boards/${board.id}/pages`, { name: "X", position: 0 })).status,
      ).toBe(403);
    }
    expect(await db.select().from(boardNodes)).toHaveLength(0);
  });
});

describe("the prototype", () => {
  it("PRO-01: plays the first page of a board with no screen, empty", async () => {
    const { client, board } = await pomelo();
    const played = await client.call<Answer<BoardPlayDTO>>(`/api/v1/boards/${board.id}/play`);
    expect(played.status).toBe(200);
    expect(played.json.data).toEqual({
      boardId: board.id,
      pageId: board.page.id,
      screens: [],
      prototype: { startId: null, links: [], broken: [], states: [] },
      flows: [],
    });
  });
});

describe("the lock order", () => {
  it("a batch beside a page's rename holding the board and its page waits, then applies", async () => {
    const { client, board } = await pomelo();
    const zone = crypto.randomUUID();
    const answer = await beside(
      async (tx) => {
        await tx`select id from board where id = ${board.id} for update`;
        await tx`update board_page set name = 'Accueil', revision = revision + 1 where id = ${board.page.id}`;
      },
      () => changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]),
    );
    expect(answer.status).toBe(200);
    expect(answer.json.data).toMatchObject({ applied: 1, revision: 3 });
  });

  it("refuses a board locked after one of its pages", async () => {
    const { organizationId, board } = await pomelo();
    const grant = grantAccess(organizationId, "member");
    await expect(
      withTransaction(async (tx) => {
        await lockPage(grant, board.page.id, tx);
        await lockBoard(grant, board.id, tx);
      }),
    ).rejects.toThrow("against the lock ranks");
  });
});

describe("a board deleted", () => {
  it("waits in the archives, answers no one, and comes back", async () => {
    const { client, board, projectId } = await pomelo();
    expect((await client.send(`/api/v1/boards/${board.id}`, DELETE)).status).toBe(204);
    expect((await readBoard(client, board.id)).status).toBe(404);
    expect((await client.call(`/api/v1/pages/${board.page.id}`)).status).toBe(404);
    expect((await listBoards(client, projectId)).json.data).toEqual([]);
    const [entry] = await db.select().from(archiveEntries);
    expect(entry).toMatchObject({ kind: "board", label: "Maquettes app", placeName: "Pomelo" });
    await client.call(`/api/v1/archives/${entry?.id}/restore`, {});
    expect((await readBoard(client, board.id)).status).toBe(200);
  });

  it("deleted for good, takes its pages, its nodes and its shares", async () => {
    const { client, board } = await pomelo();
    await changes(client, board.page.id, nested().create);
    await guestOn(client, { kind: "board", id: board.id });
    await client.send(`/api/v1/boards/${board.id}`, DELETE);
    const [entry] = await db.select().from(archiveEntries);
    expect((await client.send(`/api/v1/archives/${entry?.id}`, DELETE)).status).toBe(204);
    expect(await db.select().from(boards)).toHaveLength(0);
    expect(await db.select().from(boardPages)).toHaveLength(0);
    expect(await db.select().from(boardNodes)).toHaveLength(0);
    expect(await db.select().from(shares)).toHaveLength(0);
  });

  it("with its project archived, answers no one; its project purged takes it", async () => {
    const { client, board, projectId } = await pomelo();
    await client.send(`/api/v1/projects/${projectId}`, DELETE);
    expect((await readBoard(client, board.id)).status).toBe(404);
    const [entry] = await db
      .select()
      .from(archiveEntries)
      .where(and(eq(archiveEntries.kind, "project"), eq(archiveEntries.subjectId, projectId)));
    expect(entry?.holds).toBe(1);
    await client.send(`/api/v1/archives/${entry?.id}`, DELETE);
    expect(await db.select().from(boards)).toHaveLength(0);
  });

  it("its project purged, leaves no entry of its boards, pages or zones in the archives", async () => {
    const { client, board, projectId } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    const second = await client.call<Answer<Page>>(`/api/v1/boards/${board.id}/pages`, {
      name: "Onboarding",
      position: 1,
    });
    const other = (await makeBoard(client, projectId, "Site vitrine")).json.data;
    await client.send(`/api/v1/nodes/${ids[0]}`, DELETE);
    await client.send(`/api/v1/pages/${second.json.data.id}`, DELETE);
    await client.send(`/api/v1/boards/${other.id}`, DELETE);
    await client.send(`/api/v1/projects/${projectId}`, DELETE);
    const [project] = await db
      .select()
      .from(archiveEntries)
      .where(eq(archiveEntries.kind, "project"));
    expect((await client.send(`/api/v1/archives/${project?.id}`, DELETE)).status).toBe(204);
    const listed = await client.call<Answer<unknown[]>>("/api/v1/archives");
    expect(listed.json.data).toEqual([]);
    expect(await db.select().from(archiveEntries)).toHaveLength(0);
  });

  it("a board purged takes its pages' and zones' entries, and leaves another board's", async () => {
    const { client, board, projectId } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    await client.send(`/api/v1/nodes/${ids[0]}`, DELETE);
    const other = (await makeBoard(client, projectId, "Site vitrine")).json.data;
    const zone = crypto.randomUUID();
    await changes(client, other.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    await client.send(`/api/v1/nodes/${zone}`, DELETE);
    await client.send(`/api/v1/boards/${board.id}`, DELETE);
    const [entry] = await db.select().from(archiveEntries).where(eq(archiveEntries.kind, "board"));
    await client.send(`/api/v1/archives/${entry?.id}`, DELETE);
    const left = await db.select().from(archiveEntries);
    expect(left.map((row) => row.subjectId)).toEqual([zone]);
  });

  it("whose row went with its project's purge, answers its restore as gone", async () => {
    const { client, board, projectId } = await pomelo();
    await client.send(`/api/v1/boards/${board.id}`, DELETE);
    await client.send(`/api/v1/projects/${projectId}`, DELETE);
    const entries = await db.select().from(archiveEntries);
    const project = entries.find((entry) => entry.kind === "project");
    await client.send(`/api/v1/archives/${project?.id}`, DELETE);
    const left = entries.find((entry) => entry.kind === "board");
    const restored = await client.call<Answer<unknown>>(`/api/v1/archives/${left?.id}/restore`, {});
    expect(restored.status).toBe(404);
    expect(restored.json.code).toBe("ARCHIVE_ENTRY_NOT_FOUND");
  });

  it("a page's restore holds the board's bound on its pages", async () => {
    const { client, board, organizationId } = await pomelo();
    const second = await client.call<Answer<Page>>(`/api/v1/boards/${board.id}/pages`, {
      name: "Onboarding",
      position: 1,
    });
    await client.send(`/api/v1/pages/${second.json.data.id}`, DELETE);
    await db.insert(boardPages).values(
      Array.from({ length: BOARD_LIMITS.pagesPerBoard - 1 }, (_, i) => ({
        organizationId,
        boardId: board.id,
        name: `Page ${i + 2}`,
        position: i + 1,
      })),
    );
    const [entry] = await db.select().from(archiveEntries);
    const restored = await client.call<Answer<unknown>>(
      `/api/v1/archives/${entry?.id}/restore`,
      {},
    );
    expect(restored.status).toBe(403);
    expect(restored.json.code).toBe("PAGE_LIMIT_REACHED");
  });
});

interface Placed {
  id: string;
  parentId: string | null;
  x: number;
  y: number;
}

const placedOf = (page: Page) => page.screens as Placed[];

/** An image sent for the board, its key (`screens`' upload). */
async function sent(client: RealAuthClient, boardId: string) {
  const answer = await client.call<Answer<{ fileKey: string }>>(
    `/api/v1/boards/${boardId}/files`,
    { mediaType: "image/png", data: base64(ONE_PIXEL_PNG) },
    { "idempotency-key": crypto.randomUUID() },
  );
  expect(answer.status).toBe(201);
  return answer.json.data.fileKey;
}

const image = (id: string, fileKey: string) => ({
  op: "create",
  id,
  kind: "object",
  object: { kind: "image", fileKey },
  ...box,
});

async function entriesOf(subjectId: string) {
  return db.select().from(archiveEntries).where(eq(archiveEntries.subjectId, subjectId));
}

describe("an image placed", () => {
  it("BRD-52: keeps its groups, its lock, its layer and its angle, drawn or redrawn, and never an address it is sent", async () => {
    const { client, board } = await pomelo();
    const id = crypto.randomUUID();
    const fileKey = await sent(client, board.id);
    const held = { group: ["g1"], locked: true as const, layer: 2, angle: 30 };
    const stored = async () =>
      (await db.select().from(boardNodes).where(eq(boardNodes.id, id)))[0]?.object;
    await changes(client, board.page.id, [
      { ...image(id, fileKey), object: { kind: "image", fileKey, url: "https://x.test", ...held } },
    ]);
    expect(await stored()).toEqual({ kind: "image", fileKey, ...held });
    await changes(client, board.page.id, [
      {
        op: "redraw",
        id,
        object: { kind: "image", fileKey, video: { fileKey, url: "https://x.test" }, layer: 3 },
      },
    ]);
    // What an older tab lets go of by hand goes; the angle it does not know stays.
    expect(await stored()).toEqual({
      kind: "image",
      fileKey,
      video: { fileKey },
      layer: 3,
      angle: 30,
    });
  });
});

/** BRD-04, BRD-06: an object held by a zone or a section, as a screen is. */
describe("a drawing in a section", () => {
  const note = (id: string, parentId: string | null, x: number, y: number) => ({
    op: "create",
    id,
    kind: "object",
    object: { kind: "note", text: "N" },
    parentId,
    x,
    y,
    w: 50,
    h: 50,
  });

  /** The nested zone and sections, a note in the deepest section, one in the zone. */
  async function held() {
    const owner = await pomelo();
    const pageId = owner.board.page.id;
    const { ids, create } = nested();
    const [deep, high] = [crypto.randomUUID(), crypto.randomUUID()];
    const made = await changes(owner.client, pageId, [
      ...create,
      note(deep, ids[4] as string, 100, 100),
      note(high, ids[0] as string, 200, 200),
    ]);
    expect(made.json.data).toMatchObject({ applied: 7, skipped: [] });
    const at = async (id: string) => {
      const node = (await readPage(owner.client, pageId)).nodes.find((one) => one.id === id);
      return node ? [node.parentId, node.depth, node.x, node.y] : null;
    };
    return {
      ...owner,
      pageId,
      ids: ids as [string, string, string, string, string],
      deep,
      high,
      at,
    };
  }

  it("BRD-04: moves with it, once, whether the batch asks for the drawings or places it too", async () => {
    const { client, pageId, ids, deep, high, at } = await held();
    await changes(client, pageId, [{ op: "move", id: ids[0], x: 10, y: 20 }]);
    expect(await at(deep)).toEqual([ids[4], 0, 110, 120]);
    await changes(client, pageId, [{ op: "move", id: ids[0], x: 0, y: 0 }], { drawings: true });
    expect(await at(deep)).toEqual([ids[4], 0, 100, 100]);
    // A tab that knows no holder sends each drawing's own place beside its container's.
    await changes(
      client,
      pageId,
      [
        { op: "move", id: high, x: 210, y: 210 },
        { op: "move", id: ids[0], x: 10, y: 10 },
      ],
      { drawings: true },
    );
    expect(await at(high)).toEqual([ids[0], 0, 210, 210]);
    expect(await at(deep)).toEqual([ids[4], 0, 110, 110]);
  });

  it("BRD-03: a section dropped higher or deeper takes it along, its own level still 0", async () => {
    const { client, pageId, ids, deep, at } = await held();
    const moved = await changes(client, pageId, [
      { op: "reparent", id: ids[3], parentId: null, x: 1030, y: 30 },
    ]);
    expect(moved.json.data).toMatchObject({ applied: 1, skipped: [] });
    expect(await at(ids[4] as string)).toEqual([ids[3], 1, 1040, 40]);
    expect(await at(deep)).toEqual([ids[4], 0, 1100, 100]);
  });

  it("BRD-04: waits with a section deleted and comes back with it; undone with `release`, it goes to the holder", async () => {
    const { client, pageId, ids, deep, at } = await held();
    await changes(client, pageId, [{ op: "remove", id: ids[4] }]);
    expect(await at(deep)).toBeNull();
    await changes(client, pageId, [{ op: "restore", id: ids[4] }]);
    expect(await at(deep)).toEqual([ids[4], 0, 100, 100]);
    await changes(client, pageId, [{ op: "remove", id: ids[4], release: true }]);
    expect(await at(deep)).toEqual([ids[3], 0, 100, 100]);
  });

  it("another's change of it since the read sets the section's delete aside", async () => {
    const { client, pageId, ids, deep } = await held();
    const read = (await readPage(client, pageId)).revision;
    await changes(client, pageId, [{ op: "move", id: deep, x: 101, y: 101 }]);
    const mine = await changes(client, pageId, [
      { op: "remove", id: ids[4], base: { place: read, look: read } },
    ]);
    expect(mine.json.data.skipped).toEqual([{ id: ids[4], reason: "changed", facet: "place" }]);
  });

  it("refuses a holder that is a drawing, a holder of another board, of another organization, and itself", async () => {
    const { client, pageId, projectId, ids, deep, high, at } = await held();
    for (const list of [
      [note(crypto.randomUUID(), high, 0, 0)],
      [{ op: "reparent", id: deep, parentId: high, x: 0, y: 0 }],
      [{ op: "reparent", id: deep, parentId: deep, x: 0, y: 0 }],
    ]) {
      const refused = await changes(client, pageId, list);
      expect(refused.status).toBe(400);
      expect(refused.json.code).toBe("NODE_PARENT_INVALID");
    }
    const cycle = await changes(client, pageId, [
      { op: "reparent", id: ids[1], parentId: ids[4], x: 0, y: 0 },
    ]);
    expect(cycle.json.data.skipped).toEqual([{ id: ids[1], reason: "cycle" }]);
    const other = await client.call<Answer<Board>>(`/api/v1/projects/${projectId}/boards`, {
      name: "Autre",
    });
    const elsewhere = crypto.randomUUID();
    await changes(client, other.json.data.page.id, [
      { op: "create", id: elsewhere, kind: "zone", ...box },
    ]);
    const theirs = await signUpWithOrganization(app, "autre@test.dev", "Autre");
    const project = await theirs.client.call<Answer<{ id: string }>>("/api/v1/projects", {
      name: "Autre",
      logo: { color: "#ff7a45" },
    });
    const board = await theirs.client.call<Answer<Board>>(
      `/api/v1/projects/${project.json.data.id}/boards`,
      { name: "Autre" },
    );
    const foreign = crypto.randomUUID();
    await changes(theirs.client, board.json.data.page.id, [
      { op: "create", id: foreign, kind: "zone", ...box },
    ]);
    for (const [parentId, reason] of [
      [elsewhere, "other_page"],
      [foreign, "gone"],
      [crypto.randomUUID(), "gone"],
    ] as const) {
      const made = crypto.randomUUID();
      const skipped = await changes(client, pageId, [
        note(made, parentId, 0, 0),
        { op: "reparent", id: deep, parentId, x: 0, y: 0 },
      ]);
      expect(skipped.json.data).toMatchObject({
        applied: 0,
        skipped: [
          { id: made, reason },
          { id: deep, reason },
        ],
      });
    }
    expect(await at(deep)).toEqual([ids[4], 0, 100, 100]);
  });
});

/** BRD-52: the groups, the lock and the layer of a section and of a screen, as a drawing's. */
describe("what holds a thing on the page", () => {
  const whole = { group: ["in", "out"], locked: true, layer: -2 };

  it("BRD-52: a hold writes what it names on a zone, a drawing and a screen, and takes away what it sets to null", async () => {
    const { client, board, organizationId } = await pomelo();
    const pageId = board.page.id;
    const [zone, note] = [crypto.randomUUID(), crypto.randomUUID()];
    const screen = await screenOn(organizationId, board.id, pageId);
    await changes(client, pageId, [
      { op: "create", id: zone, kind: "zone", ...box, layer: 1 },
      { op: "create", id: note, kind: "object", object: { kind: "note", text: "N" }, ...box },
    ]);
    const read = async () => {
      const page = await readPage(client, pageId);
      const placed = placedOf(page).find((one) => one.id === screen);
      const node = (id: string) => page.nodes.find((one) => one.id === id);
      return [node(zone), node(note)?.object, placed].map((one) => {
        const { group, locked, layer } = (one ?? {}) as Partial<typeof whole>;
        return { group, locked, layer };
      });
    };
    const nothing = { group: undefined, locked: undefined, layer: undefined };
    expect(await read()).toEqual([{ ...nothing, layer: 1 }, nothing, nothing]);
    const hold = (more: object) =>
      changes(client, pageId, [
        { op: "hold", id: zone, ...more },
        { op: "hold", id: note, ...more },
        { op: "holdScreen", id: screen, ...more },
      ]);
    expect((await hold(whole)).json.data).toMatchObject({ applied: 3, skipped: [] });
    expect(await read()).toEqual([whole, whole, whole]);
    await hold({ locked: null, layer: 0 });
    const left = { group: whole.group, locked: undefined, layer: 0 };
    expect(await read()).toEqual([left, left, left]);
    // A move, a rename leave them.
    await changes(client, pageId, [
      { op: "move", id: zone, x: 5, y: 5 },
      { op: "rename", id: zone, name: "Z" },
      { op: "moveScreen", id: screen, x: 5, y: 5 },
    ]);
    expect(await read()).toEqual([left, left, left]);
    await hold({ group: null, layer: null });
    expect(await read()).toEqual([nothing, nothing, nothing]);
  });

  it("BRD-52: refuses a group of a million names, a name too long, a value of another kind", async () => {
    const { client, board } = await pomelo();
    const id = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id, kind: "zone", ...box }]);
    for (const hostile of [
      { group: Array.from({ length: 1_000_000 }, () => "g") },
      { group: ["g".repeat(65)] },
      { group: [""] },
      { group: [] },
      { locked: false },
      { layer: "9" },
    ]) {
      const refused = await changes(client, board.page.id, [{ op: "hold", id, ...hostile }]);
      expect([400, 413]).toContain(refused.status);
    }
  });
});

/** The batch's `restore` and the `release` of a `remove`. */
describe("a zone or a section undone", () => {
  it("a zone deleted then `restore`d comes back with its sections and screens, its archive entry gone", async () => {
    const { client, board, organizationId } = await pomelo();
    const { ids, create } = nested();
    await changes(client, board.page.id, create);
    const screen = await screenOn(organizationId, board.id, board.page.id, {
      parentNodeId: ids[1] as string,
      x: 40,
      y: 40,
    });
    await changes(client, board.page.id, [{ op: "remove", id: ids[0] }]);
    expect(await entriesOf(ids[0] as string)).toHaveLength(1);
    const restored = await changes(client, board.page.id, [{ op: "restore", id: ids[0] }]);
    expect(restored.status).toBe(200);
    expect(restored.json.data).toMatchObject({ applied: 1, skipped: [] });
    const page = await readPage(client, board.page.id);
    expect(page.nodes.map((node) => node.id).sort()).toEqual([...ids].sort());
    expect(placedOf(page)).toEqual([
      expect.objectContaining({ id: screen, parentId: ids[1], x: 40, y: 40 }),
    ]);
    expect(await entriesOf(ids[0] as string)).toEqual([]);
  });

  it("`restore` of one restored already: `gone`", async () => {
    const { client, board } = await pomelo();
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    await changes(client, board.page.id, [{ op: "remove", id: zone }]);
    await changes(client, board.page.id, [{ op: "restore", id: zone }]);
    const again = await changes(client, board.page.id, [{ op: "restore", id: zone }]);
    expect(again.json.data).toMatchObject({ applied: 0, skipped: [{ id: zone, reason: "gone" }] });
    expect((await readPage(client, board.page.id)).nodes.map((node) => node.id)).toEqual([zone]);
  });

  it("`restore` of one whose holder waits archived: `held`", async () => {
    const { client, board } = await pomelo();
    const [zone, section] = [crypto.randomUUID(), crypto.randomUUID()];
    await changes(client, board.page.id, [
      { op: "create", id: zone, kind: "zone", ...box },
      { op: "create", id: section, kind: "section", parentId: zone, ...box },
    ]);
    await changes(client, board.page.id, [{ op: "remove", id: section }]);
    await changes(client, board.page.id, [{ op: "remove", id: zone }]);
    const held = await changes(client, board.page.id, [{ op: "restore", id: section }]);
    expect(held.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: section, reason: "held" }],
    });
    expect(await entriesOf(section)).toHaveLength(1);
    expect((await readPage(client, board.page.id)).nodes).toEqual([]);
  });

  it("`restore` of a zone of another page: `gone`", async () => {
    const { client, board } = await pomelo();
    const other = await client.call<Answer<Page>>(`/api/v1/boards/${board.id}/pages`, {
      name: "Autre",
      position: 1,
    });
    const zone = crypto.randomUUID();
    await changes(client, other.json.data.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    await changes(client, other.json.data.id, [{ op: "remove", id: zone }]);
    const elsewhere = await changes(client, board.page.id, [{ op: "restore", id: zone }]);
    expect(elsewhere.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: zone, reason: "gone" }],
    });
    expect(await entriesOf(zone)).toHaveLength(1);
  });

  it("restore on a full page: `page_full`", async () => {
    const { client, board, organizationId } = await pomelo();
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    await changes(client, board.page.id, [{ op: "remove", id: zone }]);
    await db.insert(boardNodes).values(
      Array.from({ length: BOARD_LIMITS.nodesPerPage - 1 }, () => ({
        organizationId,
        pageId: board.page.id,
        kind: "zone" as const,
        depth: 0,
        x: 0,
        y: 0,
        w: 10,
        h: 10,
      })),
    );
    const full = await changes(client, board.page.id, [{ op: "restore", id: zone }]);
    expect(full.json.data.skipped).toEqual([{ id: zone, reason: "page_full" }]);
    expect(await entriesOf(zone)).toHaveLength(1);
  });

  it("restore in a batch after the remove committed: the zone ends live", async () => {
    const { client, board } = await pomelo();
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    await changes(client, board.page.id, [{ op: "remove", id: zone }]);
    // Every restore of a batch first: the move after it finds the zone live.
    const back = await changes(client, board.page.id, [
      { op: "move", id: zone, x: 300, y: 200 },
      { op: "restore", id: zone },
    ]);
    expect(back.json.data).toMatchObject({ applied: 2, skipped: [] });
    expect((await readPage(client, board.page.id)).nodes).toEqual([
      expect.objectContaining({ id: zone, x: 300, y: 200 }),
    ]);
  });

  it("image create then restore in one batch: both applied", async () => {
    const { client, board } = await pomelo();
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    await changes(client, board.page.id, [{ op: "remove", id: zone }]);
    const picture = crypto.randomUUID();
    const both = await changes(client, board.page.id, [
      image(picture, await sent(client, board.id)),
      { op: "restore", id: zone },
    ]);
    expect(both.status).toBe(200);
    expect(both.json.data).toMatchObject({ applied: 2, skipped: [] });
    expect((await readPage(client, board.page.id)).nodes.map((node) => node.id).sort()).toEqual(
      [picture, zone].sort(),
    );
  });

  it("restore past the bounds: skipped `bounds`, the zone still archived, its entry waits", async () => {
    const { client, board, organizationId } = await pomelo();
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    await screenOn(organizationId, board.id, board.page.id, { parentNodeId: zone, bytes: 10 });
    await changes(client, board.page.id, [{ op: "remove", id: zone }]);
    await fillScreens(organizationId, board.id, board.page.id, 1, SCREEN_LIMITS.boundBytes);
    const past = await changes(client, board.page.id, [{ op: "restore", id: zone }]);
    expect(past.status).toBe(200);
    expect(past.json.data).toMatchObject({ applied: 0, skipped: [{ id: zone, reason: "bounds" }] });
    const [row] = await db.select().from(boardNodes).where(eq(boardNodes.id, zone));
    expect(row?.archivedAt).not.toBeNull();
    expect(await entriesOf(zone)).toHaveLength(1);
  });

  it("a zone drawn around a screen, then removed with release: the screen stays on the page", async () => {
    const { client, board, organizationId } = await pomelo();
    const screen = await screenOn(organizationId, board.id, board.page.id, { x: 50, y: 60 });
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [
      { op: "create", id: zone, kind: "zone", ...box },
      { op: "reparentScreen", id: screen, parentId: zone, x: 50, y: 60 },
    ]);
    const undone = await changes(client, board.page.id, [
      { op: "remove", id: zone, release: true },
    ]);
    expect(undone.json.data).toMatchObject({ applied: 1, skipped: [] });
    const page = await readPage(client, board.page.id);
    expect(page.nodes).toEqual([]);
    expect(placedOf(page)).toEqual([
      expect.objectContaining({ id: screen, parentId: null, x: 50, y: 60 }),
    ]);
  });

  it("a zone holding a section, removed with release: the section and the screen go to the page", async () => {
    const { client, board, organizationId } = await pomelo();
    const [zone, section] = [crypto.randomUUID(), crypto.randomUUID()];
    await changes(client, board.page.id, [
      { op: "create", id: zone, kind: "zone", ...box },
      { op: "create", id: section, kind: "section", parentId: zone, ...box },
    ]);
    const screen = await screenOn(organizationId, board.id, board.page.id, { parentNodeId: zone });
    const released = await changes(client, board.page.id, [
      { op: "remove", id: zone, release: true },
    ]);
    expect(released.json.data).toMatchObject({ applied: 1, skipped: [] });
    const page = await readPage(client, board.page.id);
    // The section keeps its level, the first, on the page as in its zone.
    expect(page.nodes.map((node) => [node.id, node.parentId, node.depth])).toEqual([
      [section, null, 1],
    ]);
    expect(placedOf(page)).toEqual([expect.objectContaining({ id: screen, parentId: null })]);
  });

  it("a section drawn around a section, released: the inner one goes to the zone", async () => {
    const { client, board, organizationId } = await pomelo();
    const [zone, outer, inner] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await changes(client, board.page.id, [
      { op: "create", id: zone, kind: "zone", ...box },
      { op: "create", id: outer, kind: "section", parentId: zone, ...box },
      { op: "create", id: inner, kind: "section", parentId: outer, x: 30, y: 30, w: 200, h: 200 },
    ]);
    const screen = await screenOn(organizationId, board.id, board.page.id, {
      parentNodeId: outer,
      x: 70,
      y: 80,
    });
    const released = await changes(client, board.page.id, [
      { op: "remove", id: outer, release: true },
    ]);
    expect(released.json.data).toMatchObject({ applied: 1, skipped: [] });
    const page = await readPage(client, board.page.id);
    expect(page.nodes.map((node) => [node.id, node.parentId, node.depth, node.x])).toEqual([
      [zone, null, 0, 0],
      [inner, zone, 1, 30],
    ]);
    expect(placedOf(page)).toEqual([
      expect.objectContaining({ id: screen, parentId: zone, x: 70, y: 80 }),
    ]);
  });

  it("remove with release of an archived zone: `gone`", async () => {
    const { client, board, organizationId } = await pomelo();
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    const screen = await screenOn(organizationId, board.id, board.page.id, { parentNodeId: zone });
    await changes(client, board.page.id, [{ op: "remove", id: zone }]);
    const gone = await changes(client, board.page.id, [{ op: "remove", id: zone, release: true }]);
    expect(gone.json.data).toMatchObject({ applied: 0, skipped: [{ id: zone, reason: "gone" }] });
    expect((await readPage(client, board.page.id)).screens).toEqual([]);
    expect(await entriesOf(zone)).toHaveLength(1);
    await changes(client, board.page.id, [{ op: "restore", id: zone }]);
    expect(placedOf(await readPage(client, board.page.id))).toEqual([
      expect.objectContaining({ id: screen, parentId: zone }),
    ]);
  });

  it("an image node removed then created under its id and key within the day: placed", async () => {
    const { client, board } = await pomelo();
    const fileKey = await sent(client, board.id);
    const picture = crypto.randomUUID();
    await changes(client, board.page.id, [image(picture, fileKey)]);
    await changes(client, board.page.id, [{ op: "remove", id: picture }]);
    const again = await changes(client, board.page.id, [image(picture, fileKey)]);
    expect(again.json.data).toMatchObject({ applied: 1, skipped: [] });
    const nodes = (await readPage(client, board.page.id)).nodes as unknown as {
      id: string;
      object: { fileKey?: string } | null;
    }[];
    expect(nodes.find((node) => node.id === picture)?.object?.fileKey).toBe(fileKey);
  });
});

/**
 * BRD-29 to BRD-34: a change carrying `base`, the page revision through
 * which its sender knows what it writes, is set aside `changed` when another batch wrote that facet
 * since. "Another" is any other batch: the same person in two tabs is two senders.
 */
describe("a change on what another changed since", () => {
  /** Zone Z holding section T holding screen S, a note N, a loose screen L, a zone W; the read. */
  async function arranged() {
    const owner = await pomelo();
    const pageId = owner.board.page.id;
    const [zone, section, note, other] = Array.from({ length: 4 }, () => crypto.randomUUID()) as [
      string,
      string,
      string,
      string,
    ];
    await changes(owner.client, pageId, [
      { op: "create", id: zone, kind: "zone", name: "Z", x: 0, y: 0, w: 2000, h: 2000 },
      {
        op: "create",
        id: section,
        kind: "section",
        parentId: zone,
        name: "T",
        x: 100,
        y: 100,
        w: 1000,
        h: 1000,
      },
      {
        op: "create",
        id: note,
        kind: "object",
        object: { kind: "note", text: "N" },
        x: 3000,
        y: 0,
        w: 100,
        h: 100,
      },
      { op: "create", id: other, kind: "zone", name: "W", x: 5000, y: 0, w: 2000, h: 2000 },
    ]);
    const { organizationId, board } = owner;
    const screen = await screenOn(organizationId, board.id, pageId, {
      parentNodeId: section,
      x: 200,
      y: 200,
    });
    const loose = await screenOn(organizationId, board.id, pageId, { x: 4000, y: 0 });
    const read = (await readPage(owner.client, pageId)).revision;
    return { ...owner, pageId, zone, section, note, other, screen, loose, read };
  }
  type Arranged = Awaited<ReturnType<typeof arranged>>;
  const nodeOf = (page: Page, id: string) => page.nodes.find((node) => node.id === id);
  const screenOf = (page: Page, id: string) => placedOf(page).find((one) => one.id === id);

  /** Per op: another's change of the facet, then mine from the read before, and the facet said. */
  const STALE: Record<
    string,
    {
      theirs: (a: Arranged) => unknown[];
      mine: (a: Arranged) => unknown;
      id: keyof Arranged;
      facet: string;
    }
  > = {
    move: {
      theirs: (a) => [{ op: "move", id: a.zone, x: 10, y: 10 }],
      mine: (a) => ({ op: "move", id: a.zone, x: 50, y: 50 }),
      id: "zone",
      facet: "place",
    },
    resize: {
      theirs: (a) => [{ op: "move", id: a.zone, x: 10, y: 10 }],
      mine: (a) => ({ op: "resize", id: a.zone, x: 0, y: 0, w: 2500, h: 2500 }),
      id: "zone",
      facet: "place",
    },
    rename: {
      theirs: (a) => [{ op: "rename", id: a.zone, name: "Leur nom" }],
      mine: (a) => ({ op: "rename", id: a.zone, name: "Mon nom" }),
      id: "zone",
      facet: "look",
    },
    recolor: {
      theirs: (a) => [{ op: "rename", id: a.zone, name: "Leur nom" }],
      mine: (a) => ({ op: "recolor", id: a.zone, color: "#e5484d" }),
      id: "zone",
      facet: "look",
    },
    redraw: {
      theirs: (a) => [{ op: "redraw", id: a.note, object: { kind: "note", text: "Leur texte" } }],
      mine: (a) => ({ op: "redraw", id: a.note, object: { kind: "note", text: "Mon texte" } }),
      id: "note",
      facet: "look",
    },
    reparent: {
      theirs: (a) => [{ op: "move", id: a.section, x: 150, y: 150 }],
      mine: (a) => ({ op: "reparent", id: a.section, parentId: a.other, x: 5100, y: 100 }),
      id: "section",
      facet: "place",
    },
    remove: {
      theirs: (a) => [
        { op: "rename", id: a.note, name: "" },
        { op: "redraw", id: a.note, object: { kind: "note", text: "Lu" } },
      ],
      mine: (a) => ({ op: "remove", id: a.note }),
      id: "note",
      facet: "look",
    },
    hold: {
      theirs: (a) => [{ op: "hold", id: a.zone, group: ["theirs"] }],
      mine: (a) => ({ op: "hold", id: a.zone, group: ["mine"] }),
      id: "zone",
      facet: "look",
    },
    holdScreen: {
      theirs: (a) => [{ op: "holdScreen", id: a.loose, locked: true }],
      mine: (a) => ({ op: "holdScreen", id: a.loose, layer: 3 }),
      id: "loose",
      facet: "place",
    },
    moveScreen: {
      theirs: (a) => [{ op: "moveScreen", id: a.loose, x: 4100, y: 0 }],
      mine: (a) => ({ op: "moveScreen", id: a.loose, x: 4500, y: 500 }),
      id: "loose",
      facet: "place",
    },
    reparentScreen: {
      theirs: (a) => [{ op: "moveScreen", id: a.loose, x: 4100, y: 0 }],
      mine: (a) => ({ op: "reparentScreen", id: a.loose, parentId: a.other, x: 5100, y: 100 }),
      id: "loose",
      facet: "place",
    },
    resizeScreen: {
      theirs: (a) => [{ op: "moveScreen", id: a.loose, x: 4100, y: 0 }],
      mine: (a) => ({ op: "resizeScreen", id: a.loose, x: 4000, y: 0, w: 800, h: 844 }),
      id: "loose",
      facet: "place",
    },
  };

  it("every op that writes a facet has its stale case", () => {
    const ops = [...nodeChangeSchema.options, ...screenChangeSchema.options]
      .map((option) => ("options" in option ? "create" : option.shape.op.value))
      .filter((op) => op !== "create" && op !== "restore");
    expect(Object.keys(STALE).sort()).toEqual([...new Set<string>(ops)].sort());
  });

  for (const [op, stale] of Object.entries(STALE)) {
    it(`BRD-29: \`${op}\` from a read before another's change of its ${stale.facet}: set aside \`changed\``, async () => {
      const a = await arranged();
      await changes(a.client, a.pageId, stale.theirs(a));
      const before = await readPage(a.client, a.pageId);
      const id = a[stale.id] as string;
      const mine = await changes(a.client, a.pageId, [
        {
          ...(stale.mine(a) as object),
          // A remove knows each facet through its own base.
          base: op === "remove" ? { place: a.read, look: a.read } : a.read,
        },
      ]);
      expect(mine.status).toBe(200);
      expect(mine.json.data).toMatchObject({
        applied: 0,
        skipped: [{ id, reason: "changed", facet: stale.facet }],
      });
      // Theirs stays: nothing of mine was written.
      const after = await readPage(a.client, a.pageId);
      expect([nodeOf(after, id), screenOf(after, id)]).toEqual([
        nodeOf(before, id),
        screenOf(before, id),
      ]);
    });
  }

  it("a remove with `release`, from a read before another moved what it releases: `changed`", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "moveScreen", id: a.screen, x: 300, y: 300 }]);
    const mine = await changes(a.client, a.pageId, [
      { op: "remove", id: a.section, release: true, base: { place: a.read, look: a.read } },
    ]);
    expect(mine.json.data).toMatchObject({
      skipped: [{ id: a.section, reason: "changed", facet: "place" }],
    });
    expect(nodeOf(await readPage(a.client, a.pageId), a.section)).toBeDefined();
  });

  it("BRD-04: a zone moved with a screen it holds moved by hand, one batch from one read: each screen where its own move, or the zone, put it", async () => {
    const a = await arranged();
    const kept = await screenOn(a.organizationId, a.board.id, a.pageId, {
      parentNodeId: a.section,
      x: 700,
      y: 200,
    });
    const mine = await changes(a.client, a.pageId, [
      { op: "move", id: a.zone, x: 50, y: -20, base: a.read },
      { op: "moveScreen", id: a.screen, x: 7, y: 8, base: a.read },
    ]);
    expect(mine.json.data).toMatchObject({ applied: 2, skipped: [] });
    const page = await readPage(a.client, a.pageId);
    expect(screenOf(page, a.screen)).toMatchObject({ x: 7, y: 8 });
    expect(screenOf(page, kept)).toMatchObject({ x: 750, y: 180 });
  });

  it("my release of Z and my move of the screen it held, one batch: both applied", async () => {
    const { client, board, organizationId } = await pomelo();
    const zone = crypto.randomUUID();
    await changes(client, board.page.id, [{ op: "create", id: zone, kind: "zone", ...box }]);
    const screen = await screenOn(organizationId, board.id, board.page.id, {
      parentNodeId: zone,
      x: 50,
      y: 60,
    });
    const read = (await readPage(client, board.page.id)).revision;
    // Offline, an undo of the zone drawn around the screen, then a drag of it: one batch.
    const answer = await changes(client, board.page.id, [
      { op: "remove", id: zone, release: true, base: { place: read, look: read } },
      { op: "moveScreen", id: screen, x: 400, y: 400, base: read },
    ]);
    expect(answer.json.data).toMatchObject({ applied: 2, skipped: [] });
    expect(placedOf(await readPage(client, board.page.id))).toEqual([
      expect.objectContaining({ id: screen, parentId: null, x: 400, y: 400 }),
    ]);
  });

  it("I move Z, then delete it before a read: the delete applies, a base per facet", async () => {
    const a = await arranged();
    const moved = await changes(a.client, a.pageId, [
      { op: "move", id: a.other, x: 5100, y: 0, base: a.read },
    ]);
    const answered = moved.json.data.revision;
    const removed = await changes(a.client, a.pageId, [
      { op: "remove", id: a.other, base: { place: answered, look: a.read } },
    ]);
    expect(removed.json.data).toMatchObject({ applied: 1, skipped: [] });
    expect(nodeOf(await readPage(a.client, a.pageId), a.other)).toBeUndefined();
  });

  it("a remove's base per facet still sets aside a rename by another since", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "rename", id: a.other, name: "Leur nom" }]);
    const removed = await changes(a.client, a.pageId, [
      { op: "remove", id: a.other, base: { place: a.read, look: a.read } },
    ]);
    expect(removed.json.data).toMatchObject({
      skipped: [{ id: a.other, reason: "changed", facet: "look" }],
    });
  });

  it("resize answered, the other's move inside, my queued delete: set aside `changed`", async () => {
    const a = await arranged();
    // Julian's read: T and the screen S inside it, at `a.read`. Offline, he resizes T (kept) and
    // deletes T (queued): nothing leaves yet.
    // Nathaniel moves S inside T, past Julian's read.
    const theirs = await changes(a.client, a.pageId, [
      { op: "moveScreen", id: a.screen, x: 300, y: 300, base: a.read },
    ]);
    expect(theirs.json.data).toMatchObject({ applied: 1, skipped: [] });
    // Julian reconnects: the kept resize leaves with its base, and is answered.
    const resized = await changes(a.client, a.pageId, [
      { op: "resize", id: a.section, x: 100, y: 100, w: 1200, h: 1200, base: a.read },
    ]);
    expect(resized.json.data).toMatchObject({ applied: 1, skipped: [] });
    expect(resized.json.data.revision).toBeGreaterThan(theirs.json.data.revision);
    // The queued delete leaves with the bases the store gives it after that answer
    // (`page-changes.test.tsx`, the same order): T's place seen at the resize's answer, but S's
    // only at the read, so the container's place is the oldest of the two.
    const removed = await changes(a.client, a.pageId, [
      { op: "remove", id: a.section, base: { place: a.read, look: a.read } },
    ]);
    expect(removed.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: a.section, reason: "changed", facet: "place" }],
    });
    const page = await readPage(a.client, a.pageId);
    expect(nodeOf(page, a.section)).toMatchObject({ w: 1200, h: 1200 });
    expect(screenOf(page, a.screen)).toMatchObject({ parentId: a.section, x: 300, y: 300 });
    expect(await entriesOf(a.section)).toHaveLength(0);
  });

  it("my answered move of Z carried a screen another put inside; my queued remove of Z: `changed`", async () => {
    const a = await arranged();
    // Nathaniel puts the loose screen into Z, past my read.
    await changes(a.client, a.pageId, [
      { op: "reparentScreen", id: a.loose, parentId: a.zone, x: 1500, y: 1500 },
    ]);
    // My kept move of Z, answered: it carries his screen, stamping it with my revision.
    const moved = await changes(a.client, a.pageId, [
      { op: "move", id: a.zone, x: 100, y: 0, base: a.read },
    ]);
    expect(moved.json.data).toMatchObject({ applied: 1, skipped: [] });
    // My queued remove of Z: a container's place known through the last read drawn.
    const removed = await changes(a.client, a.pageId, [
      { op: "remove", id: a.zone, base: { place: a.read, look: a.read } },
    ]);
    expect(removed.json.data).toMatchObject({
      skipped: [{ id: a.zone, reason: "changed", facet: "place" }],
    });
    expect(screenOf(await readPage(a.client, a.pageId), a.loose)).toMatchObject({
      parentId: a.zone,
    });
  });

  it("a container I know empty, a screen another put in it since; my remove of it: `changed`", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [
      { op: "reparentScreen", id: a.loose, parentId: a.other, x: 5100, y: 100 },
    ]);
    const removed = await changes(a.client, a.pageId, [
      { op: "remove", id: a.other, base: { place: a.read, look: a.read } },
    ]);
    expect(removed.json.data).toMatchObject({
      skipped: [{ id: a.other, reason: "changed", facet: "place" }],
    });
    expect(nodeOf(await readPage(a.client, a.pageId), a.other)).toBeDefined();
  });

  it("another renamed a section held inside Z; my stale remove of Z: `changed`, nothing archived", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "rename", id: a.section, name: "Leur nom" }]);
    const removed = await changes(a.client, a.pageId, [
      { op: "remove", id: a.zone, base: { place: a.read, look: a.read } },
    ]);
    expect(removed.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: a.zone, reason: "changed", facet: "look" }],
    });
    expect(await entriesOf(a.zone)).toHaveLength(0);
    expect(nodeOf(await readPage(a.client, a.pageId), a.section)).toMatchObject({
      name: "Leur nom",
    });
  });

  it("no base: applied as today, the last write wins", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "move", id: a.zone, x: 10, y: 10 }]);
    const mine = await changes(a.client, a.pageId, [{ op: "move", id: a.zone, x: 50, y: 50 }]);
    expect(mine.json.data).toMatchObject({ applied: 1, skipped: [] });
    expect(nodeOf(await readPage(a.client, a.pageId), a.zone)).toMatchObject({ x: 50, y: 50 });
  });

  it("a create then a move of it in one batch: both applied", async () => {
    const a = await arranged();
    const made = crypto.randomUUID();
    const answer = await changes(a.client, a.pageId, [
      { op: "create", id: made, kind: "zone", x: 9000, y: 0, w: 100, h: 100 },
      { op: "move", id: made, x: 9100, y: 0, base: a.read },
    ]);
    expect(answer.json.data).toMatchObject({ applied: 2, skipped: [] });
  });

  it("a move then a resize of one zone, one base: both applied, my batch never sets aside its own", async () => {
    const a = await arranged();
    const answer = await changes(a.client, a.pageId, [
      { op: "move", id: a.zone, x: 10, y: 10, base: a.read },
      { op: "resize", id: a.zone, x: 10, y: 10, w: 2200, h: 2200, base: a.read },
    ]);
    expect(answer.json.data).toMatchObject({ applied: 2, skipped: [] });
  });

  it("BRD-32: a rename against another's move of the same zone: both stay", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "move", id: a.zone, x: 10, y: 10 }]);
    const mine = await changes(a.client, a.pageId, [
      { op: "rename", id: a.zone, name: "Inscription", base: a.read },
    ]);
    expect(mine.json.data).toMatchObject({ applied: 1, skipped: [] });
    expect(nodeOf(await readPage(a.client, a.pageId), a.zone)).toMatchObject({
      name: "Inscription",
      x: 10,
      y: 10,
    });
  });

  it("BRD-31: a change on what another deleted: `gone`, theirs stays deleted", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [
      { op: "remove", id: a.note },
      { op: "remove", id: a.other },
    ]);
    const mine = await changes(a.client, a.pageId, [
      { op: "move", id: a.note, x: 1, y: 1, base: a.read },
      { op: "rename", id: a.other, name: "W2", base: a.read },
    ]);
    expect(mine.json.data).toMatchObject({
      applied: 0,
      skipped: [
        { id: a.note, reason: "gone" },
        { id: a.other, reason: "gone" },
      ],
    });
    const page = await readPage(a.client, a.pageId);
    expect([nodeOf(page, a.note), nodeOf(page, a.other)]).toEqual([undefined, undefined]);
    expect(await entriesOf(a.other)).toHaveLength(1);
  });

  it("a zone moved by another, then my move of a screen it holds from before: `changed`", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "move", id: a.zone, x: 0, y: 500 }]);
    const mine = await changes(a.client, a.pageId, [
      { op: "moveScreen", id: a.screen, x: 250, y: 250, base: a.read },
    ]);
    expect(mine.json.data).toMatchObject({
      skipped: [{ id: a.screen, reason: "changed", facet: "place" }],
    });
    expect(screenOf(await readPage(a.client, a.pageId), a.screen)).toMatchObject({ y: 700 });
  });

  it("B moved a section inside Z; my drag of Z from before: the section is set aside and stands at B's place plus my offset", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "move", id: a.section, x: 300, y: 300 }]);
    // My drag of Z by (+1000, 0), the store's order: the zone, then what it carries, each absolute.
    const mine = await changes(a.client, a.pageId, [
      { op: "move", id: a.zone, x: 1000, y: 0, base: a.read },
      { op: "move", id: a.section, x: 1100, y: 100, base: a.read },
      { op: "moveScreen", id: a.screen, x: 1200, y: 200, base: a.read },
    ]);
    expect(mine.json.data).toMatchObject({
      applied: 1,
      skipped: [
        { id: a.section, reason: "changed", facet: "place" },
        { id: a.screen, reason: "changed", facet: "place" },
      ],
    });
    const page = await readPage(a.client, a.pageId);
    expect(nodeOf(page, a.zone)).toMatchObject({ x: 1000, y: 0 });
    expect(nodeOf(page, a.section)).toMatchObject({ x: 1300, y: 300 });
    expect(screenOf(page, a.screen)).toMatchObject({ x: 1400, y: 400 });
  });

  it("restore then move of one zone in one batch: both applied", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "remove", id: a.other }]);
    const read = (await readPage(a.client, a.pageId)).revision;
    const answer = await changes(a.client, a.pageId, [
      { op: "restore", id: a.other },
      { op: "move", id: a.other, x: 6000, y: 0, base: read },
    ]);
    expect(answer.json.data).toMatchObject({ applied: 2, skipped: [] });
    expect(answer.json.data.revision).toBe((await readPage(a.client, a.pageId)).revision);
  });

  it("B moved a screen into Z; my stale remove of Z: `changed`, Z and the screen stay", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [
      { op: "reparentScreen", id: a.loose, parentId: a.zone, x: 1500, y: 1500 },
    ]);
    const mine = await changes(a.client, a.pageId, [
      { op: "remove", id: a.zone, base: { place: a.read, look: a.read } },
    ]);
    expect(mine.json.data).toMatchObject({
      applied: 0,
      skipped: [{ id: a.zone, reason: "changed", facet: "place" }],
    });
    const page = await readPage(a.client, a.pageId);
    expect(nodeOf(page, a.zone)).toBeDefined();
    expect(screenOf(page, a.loose)).toMatchObject({ parentId: a.zone });
  });

  it("a stale remove of Z in a batch with no screen change: a screen inside moved since sets it aside", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "moveScreen", id: a.screen, x: 300, y: 300 }]);
    const mine = await changes(a.client, a.pageId, [
      { op: "remove", id: a.zone, base: { place: a.read, look: a.read } },
    ]);
    expect(mine.json.data).toMatchObject({
      skipped: [{ id: a.zone, reason: "changed", facet: "place" }],
    });
    expect(await entriesOf(a.zone)).toHaveLength(0);
  });

  it("B created a section in Z; my stale remove of Z: `changed`", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [
      {
        op: "create",
        id: crypto.randomUUID(),
        kind: "section",
        parentId: a.zone,
        x: 1200,
        y: 1200,
        w: 300,
        h: 300,
      },
    ]);
    const mine = await changes(a.client, a.pageId, [
      { op: "remove", id: a.zone, base: { place: a.read, look: a.read } },
    ]);
    expect(mine.json.data).toMatchObject({
      skipped: [{ id: a.zone, reason: "changed", facet: "place" }],
    });
  });

  it("BRD-33: B resized Z; my stale drag of Z: Z, its sections and its screens stay, all set aside with it", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "resize", id: a.zone, x: 0, y: 0, w: 2400, h: 2400 }]);
    const before = await readPage(a.client, a.pageId);
    const mine = await changes(a.client, a.pageId, [
      { op: "move", id: a.zone, x: 1000, y: 0, base: a.read },
      { op: "move", id: a.section, x: 1100, y: 100, base: a.read },
      { op: "moveScreen", id: a.screen, x: 1200, y: 200, base: a.read },
    ]);
    expect(mine.json.data).toMatchObject({
      applied: 0,
      skipped: [
        { id: a.zone, reason: "changed", facet: "place" },
        { id: a.section, reason: "changed", facet: "place" },
        { id: a.screen, reason: "changed", facet: "place" },
      ],
    });
    const after = await readPage(a.client, a.pageId);
    for (const id of [a.zone, a.section]) expect(nodeOf(after, id)).toEqual(nodeOf(before, id));
    expect(screenOf(after, a.screen)).toEqual(screenOf(before, a.screen));
  });

  it("a release by another, then my stale reparent of a released screen: `changed`", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "remove", id: a.section, release: true }]);
    const mine = await changes(a.client, a.pageId, [
      { op: "reparentScreen", id: a.screen, parentId: a.other, x: 5100, y: 100, base: a.read },
    ]);
    expect(mine.json.data).toMatchObject({
      skipped: [{ id: a.screen, reason: "changed", facet: "place" }],
    });
    expect(screenOf(await readPage(a.client, a.pageId), a.screen)).toMatchObject({
      parentId: a.zone,
    });
  });

  it("BRD-33: five screens moved together, two moved since by another: three applied, two `changed`", async () => {
    const a = await arranged();
    const five = await Promise.all(
      [0, 1, 2, 3, 4].map((n) =>
        screenOn(a.organizationId, a.board.id, a.pageId, { x: 8000 + n * 500, y: 0 }),
      ),
    );
    const read = (await readPage(a.client, a.pageId)).revision;
    const [one = "", two = ""] = five;
    await changes(a.client, a.pageId, [
      { op: "moveScreen", id: one, x: 8000, y: 3000 },
      { op: "moveScreen", id: two, x: 8500, y: 3000 },
    ]);
    const mine = await changes(
      a.client,
      a.pageId,
      five.map((id, n) => ({ op: "moveScreen", id, x: 8000 + n * 500, y: 6000, base: read })),
    );
    expect(mine.json.data.applied).toBe(3);
    expect(mine.json.data.skipped).toEqual([
      { id: one, reason: "changed", facet: "place" },
      { id: two, reason: "changed", facet: "place" },
    ]);
    const page = await readPage(a.client, a.pageId);
    expect(five.map((id) => screenOf(page, id)?.y)).toEqual([3000, 3000, 6000, 6000, 6000]);
  });

  it("500 screen moves with bases, one stale: 499 applied, one `changed`, in no more statements", async () => {
    const a = await arranged();
    await fillScreens(a.organizationId, a.board.id, a.pageId, 500, 1);
    const ids = placedOf(await readPage(a.client, a.pageId))
      .map((one) => one.id)
      .filter((id) => id !== a.screen && id !== a.loose);
    const moves = (y: number) => ids.map((id) => ({ op: "moveScreen", id, x: 0, y }));
    const blind = await countStatements(() => changes(a.client, a.pageId, moves(10)));
    const read = (await readPage(a.client, a.pageId)).revision;
    await changes(a.client, a.pageId, [{ op: "moveScreen", id: ids[0], x: 0, y: 99 }]);
    let answer: Awaited<ReturnType<typeof changes>> | null = null;
    const based = await countStatements(async () => {
      answer = await changes(
        a.client,
        a.pageId,
        moves(20).map((move) => ({ ...move, base: read })),
      );
    });
    expect((answer as Awaited<ReturnType<typeof changes>> | null)?.json.data).toMatchObject({
      applied: 499,
      skipped: [{ id: ids[0], reason: "changed" }],
    });
    expect(based).toBeLessThanOrEqual(blind);
  }, 60_000);

  it("a batch with bases replayed under its key: the same answer, nothing set aside the second time", async () => {
    const a = await arranged();
    const key = crypto.randomUUID();
    const send = () =>
      a.client.call<Answer<Changed>>(
        `/api/v1/pages/${a.pageId}/changes`,
        { changes: [{ op: "move", id: a.zone, x: 10, y: 10, base: a.read }] },
        { "idempotency-key": key },
      );
    const first = await send();
    const second = await send();
    expect(first.json.data).toMatchObject({ applied: 1, skipped: [] });
    expect(second.json.data).toEqual(first.json.data);
  });

  it("an archived then restored zone: my stale move of it `changed`, my stale move of a screen inside applied", async () => {
    const a = await arranged();
    await changes(a.client, a.pageId, [{ op: "remove", id: a.zone }]);
    const [entry] = await entriesOf(a.zone);
    expect((await a.client.call(`/api/v1/archives/${entry?.id}/restore`, {})).status).toBe(200);
    const zone = await changes(a.client, a.pageId, [
      { op: "move", id: a.zone, x: 10, y: 10, base: a.read },
    ]);
    expect(zone.json.data).toMatchObject({
      skipped: [{ id: a.zone, reason: "changed", facet: "place" }],
    });
    const screen = await changes(a.client, a.pageId, [
      { op: "moveScreen", id: a.screen, x: 250, y: 250, base: a.read },
    ]);
    expect(screen.json.data).toMatchObject({ applied: 1, skipped: [] });
  });
});

describe("the batch's restore beside another write", () => {
  beforeEach(() => {
    clearTestUser();
  });
  for (const race of BOARDS_RESTORE_RACES) it(race.name, race.run, 30_000);
  for (const race of BOARDS_REVISION_RACES) it(race.name, race.run, 30_000);
});

describeIsolation(boardsIsolation, boardsIsolationMore);
