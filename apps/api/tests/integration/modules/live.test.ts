import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { join } from "node:path";
import { type ApiResponse, LIMITS, type RealtimeEvent } from "@app/types";
import type { LiveEvent } from "@app/types/modules/live/dto";
import { LIVE_LIMITS } from "@app/types/modules/live/limits";
import { SCREENS_JOBS } from "@app/types/modules/screens/jobs";
import { count, eq, sql } from "drizzle-orm";
import { startJobSender, stopJobSender } from "../../../src/db/jobs";
import {
  agentLinkScope,
  agentLinks,
  auditLog,
  invitation,
  liveContext,
  screens,
  shares,
  user as userTable,
} from "../../../src/db/schema";
import { migrateJobs } from "../../../src/integrations/pg-boss";
import { contextOf, setLiveTimings } from "../../../src/modules/live";
import { roomKey } from "../../../src/modules/live/key";
import { currentRooms, packed, Rooms, roomPerson } from "../../../src/modules/live/room";
import { postMoves as postMovesOn } from "../../../src/modules/live/service";
import { setRealtimeTimings } from "../../../src/modules/realtime";
import { clearTestUser, useRealAuth } from "../../helpers/auth-mock";
import { db, jobsConnection, POSTGRES_URL, resetDb } from "../../helpers/db";
import {
  addTestMember,
  insertTestAgentLink,
  insertTestUser,
  type TestUser,
  testCaller,
} from "../../helpers/factories";
import { describeIsolation } from "../../helpers/isolation";
import {
  type Heard,
  heard,
  joinedOf,
  openAgentRoom,
  openChanges,
  openRoom,
  postMoves,
  postVisit,
  postVisitMoves,
} from "../../helpers/live";
import { type RealAuthClient, signedIn, signUpWithOrganization } from "../../helpers/real-auth";
import { announces } from "../../helpers/realtime";
import { ONE_PIXEL_PNG, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";
import { liveIsolation } from "./live.isolation";

/** `live`: who is on a board, their cursors and drags, and a board's changes carried to all on it (BRD-07, BRD-08, PRJ-03). */
const app = createTestApp();

type Answer<T> = ApiResponse<T> & { code?: string };
interface Board {
  id: string;
  page: { id: string };
}

const opened: Heard<unknown>[] = [];
function keep<E>(stream: Heard<E>): Heard<E> {
  opened.push(stream as Heard<unknown>);
  return stream;
}

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  useRealAuth();
  await setLiveTimings();
  // The preload's streams end after 300 ms, before a slow machine wrote what they wait for.
  await setRealtimeTimings({ lifetimeMs: 60_000, heartbeatMs: 100 });
});

afterEach(async () => {
  for (const stream of opened.splice(0)) await stream.close();
  await setLiveTimings();
  await setRealtimeTimings({ lifetimeMs: 300, heartbeatMs: 100 });
});

/** Nathaniel, owner of Cod'Hash: Pomelo, its boards Maquettes app and Explorations. */
async function pomelo() {
  const owner = await signUpWithOrganization(app, "nathaniel@test.dev", "Cod'Hash");
  const project = await owner.client.call<Answer<{ id: string; revision: number }>>(
    "/api/v1/projects",
    { name: "Pomelo", logo: { color: "#ff7a45" } },
  );
  const projectId = project.json.data.id;
  const board = async (name: string) =>
    (await owner.client.call<Answer<Board>>(`/api/v1/projects/${projectId}/boards`, { name })).json
      .data;
  return {
    ...owner,
    projectId,
    projectRevision: project.json.data.revision,
    board: await board("Maquettes app"),
    other: await board("Explorations"),
  };
}

/** A member with a role in the owner's organization, signed in on it. */
async function memberAs(organizationId: string, role: "editor" | "viewer", name: string) {
  const email = `${name.toLowerCase()}@test.dev`;
  const person = await insertTestUser({ email, name });
  await addTestMember(organizationId, person.id, role);
  const client = await signedIn(app, email);
  await client.call("/api/auth/organization/set-active", { organizationId });
  return { client, person };
}

/** Shares `target` with Camille, who accepts and comes in as a guest. */
async function guestOn(owner: RealAuthClient, target: { kind: "project" | "board"; id: string }) {
  const shared = await owner.call<Answer<{ id: string }>>("/api/v1/shares", {
    target,
    email: "camille@test.dev",
    access: "comment",
  });
  expect(shared.status).toBe(201);
  const camille = await signedIn(app, "camille@test.dev");
  const [pending] = await db.select().from(invitation).where(eq(invitation.role, "guest"));
  await camille.call("/api/auth/organization/accept-invitation", { invitationId: pending?.id });
  return { camille, shareId: shared.json.data.id };
}

const isPresent = (name: string) => (event: LiveEvent) =>
  event.type === "present" && event.person.name === name;
const isPresentUser = (userId: string) => (event: LiveEvent) =>
  event.type === "present" && event.person.userId === userId;

function changes(client: RealAuthClient, pageId: string, list: unknown[]) {
  return client.call<Answer<{ revision: number }>>(
    `/api/v1/pages/${pageId}/changes`,
    { changes: list },
    { "idempotency-key": crypto.randomUUID() },
  );
}

const zone = () => ({
  op: "create",
  id: crypto.randomUUID(),
  kind: "zone",
  parentId: null,
  name: "Parcours",
  x: 0,
  y: 0,
  w: 800,
  h: 600,
});

/** Within `ms`, or the scenario's bound is missed. */
async function within<T>(ms: number, work: Promise<T>): Promise<{ value: T; tookMs: number }> {
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`not within ${ms} ms`)), ms);
  });
  try {
    const value = await Promise.race([work, late]);
    return { value, tookMs: performance.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

describe("live: who is on a board (BRD-08)", () => {
  it("BRD-08: who opens the board hears the others, named, and their cursors on the page, never their own", async () => {
    const { client, board, organizationId, userId } = await pomelo();
    const julian = await memberAs(organizationId, "editor", "Julian");
    const mine = keep(await openRoom(client, board.id));
    expect(mine.status).toBe(200);
    const me = await joinedOf(mine);
    expect(me.key.length).toBeGreaterThanOrEqual(32);
    const theirs = keep(await openRoom(julian.client, board.id));
    const him = await joinedOf(theirs);
    // Each hears the other arrive, the one already there included.
    const arrived = (await mine.until(isPresent("Julian"))).at(-1);
    expect(arrived).toMatchObject({ type: "present", person: { connection: him.connection } });
    expect((await theirs.until(isPresentUser(userId))).at(-1)).toMatchObject({
      person: { connection: me.connection },
    });
    const moved = await postMoves(app, {
      key: him.key,
      pageId: board.page.id,
      cursor: { x: 120, y: 340 },
      drag: null,
    });
    expect(moved.status).toBe(204);
    const cursor = (await mine.until((e) => e.type === "moved")).at(-1);
    expect(cursor).toEqual({
      type: "moved",
      connection: him.connection,
      pageId: board.page.id,
      cursor: { x: 120, y: 340 },
      drag: null,
    });
    // The part of the page he looks at, told with the move that changed it: who follows him shows it.
    await postMoves(app, {
      key: him.key,
      pageId: board.page.id,
      cursor: { x: 130, y: 340 },
      drag: null,
      context: { selection: [board.page.id], view: { x: -200, y: 50, w: 1440, h: 900 } },
    });
    const seen = await mine.until((e) => e.type === "moved" && e.view !== undefined);
    // And what he has selected, drawn in his colour by those on the page.
    expect(seen.at(-1)).toMatchObject({
      connection: him.connection,
      cursor: { x: 130, y: 340 },
      view: { x: -200, y: 50, w: 1440, h: 900 },
      selection: [board.page.id],
    });
    // Whom he follows, told when it changes, and kept by a move that says nothing of it.
    await postMoves(app, {
      key: him.key,
      pageId: board.page.id,
      cursor: { x: 131, y: 340 },
      drag: null,
      follows: userId,
    });
    const led = await mine.until((e) => e.type === "moved" && e.follows !== undefined);
    expect(led.at(-1)).toMatchObject({ connection: him.connection, follows: userId });
    // His own move never comes back to him.
    await postMoves(app, {
      key: me.key,
      pageId: board.page.id,
      cursor: { x: 1, y: 1 },
      drag: null,
    });
    const heardByHim = await theirs.until((e) => e.type === "moved");
    expect(heardByHim.at(-1)).toMatchObject({ connection: me.connection });
    expect(
      heardByHim.some((e) => e.type === "moved" && e.connection === him.connection),
    ).toBeFalse();
  });

  it("BRD-08: two tabs of one person are two cursors of one person, and a tab closed is heard as left", async () => {
    const { client, board, organizationId } = await pomelo();
    const julian = await memberAs(organizationId, "editor", "Julian");
    const mine = keep(await openRoom(client, board.id));
    await joinedOf(mine);
    const first = keep(await openRoom(julian.client, board.id));
    const second = keep(await openRoom(julian.client, board.id));
    const a = await joinedOf(first);
    const b = await joinedOf(second);
    expect(a.connection).not.toBe(b.connection);
    const seen = new Map<string, string>();
    await mine.until((e) => {
      if (e.type === "present") seen.set(e.person.connection, e.person.userId);
      return seen.size === 2;
    });
    expect(new Set(seen.values()).size).toBe(1);
    await second.close();
    expect((await mine.until((e) => e.type === "left")).at(-1)).toEqual({
      type: "left",
      connection: b.connection,
    });
  });

  it("BRD-08: a drag is heard as it moves, before its batch, and writes nothing", async () => {
    const { client, board, organizationId, userId } = await pomelo();
    const made = zone();
    await changes(client, board.page.id, [made]);
    const julian = await memberAs(organizationId, "editor", "Julian");
    const watching = keep(await openRoom(julian.client, board.id));
    await joinedOf(watching);
    const dragging = keep(await openRoom(client, board.id));
    const me = await joinedOf(dragging);
    await watching.until(isPresentUser(userId));
    const before = (await db.select({ entries: count() }).from(auditLog))[0]?.entries;
    const tookMs: number[] = [];
    for (let step = 1; step <= 5; step++) {
      const sent = performance.now();
      await postMoves(app, {
        key: me.key,
        pageId: board.page.id,
        cursor: { x: 10 * step, y: 10 * step },
        drag: { ids: [made.id], dx: 10 * step, dy: 5 * step },
      });
      const heard = await within(
        1000,
        watching.until((e) => e.type === "moved" && e.drag?.dx === 10 * step),
      );
      tookMs.push(performance.now() - sent);
      expect(heard.value.at(-1)).toMatchObject({
        drag: { ids: [made.id], dx: 10 * step, dy: 5 * step },
      });
    }
    // The record is the batch at the gesture's end: nothing was written meanwhile.
    const after = (await db.select({ entries: count() }).from(auditLog))[0]?.entries;
    expect(after).toBe(before);
    const page = await client.call<Answer<{ nodes: { id: string; x: number }[] }>>(
      `/api/v1/pages/${board.page.id}`,
    );
    expect(page.json.data.nodes.find((n) => n.id === made.id)?.x).toBe(0);
    process.stdout.write(
      `live: a remote drag heard in ${Math.max(...tookMs).toFixed(1)} ms at most (${tookMs.map((t) => t.toFixed(1)).join(", ")})\n`,
    );
  });

  it("refuses a key it never gave or that expired, a drag past its bound and a burst past its rate", async () => {
    await setLiveTimings({ heartbeatMs: 150 });
    const { client, board } = await pomelo();
    const room = keep(await openRoom(client, board.id));
    const me = await joinedOf(room);
    const unknown = await postMoves(app, {
      key: "x".repeat(43),
      pageId: board.page.id,
      cursor: null,
      drag: null,
    });
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { code: string }).code).toBe("BOARD_NOT_FOUND");
    const past = await postMoves(app, {
      key: me.key,
      pageId: board.page.id,
      cursor: null,
      drag: {
        ids: Array.from({ length: LIVE_LIMITS.dragIds + 1 }, () => crypto.randomUUID()),
        dx: 1,
        dy: 1,
      },
    });
    expect(past.status).toBe(400);
    const answers: number[] = [];
    const begun = Date.now();
    for (let i = 0; i < LIVE_LIMITS.movesPerSecond * 2; i++)
      answers.push(
        (
          await postMoves(app, {
            key: me.key,
            pageId: board.page.id,
            cursor: { x: i, y: i },
            drag: null,
          })
        ).status,
      );
    // The burst, and what came back of its budget while a slow machine sent it.
    const regained = Math.ceil(((Date.now() - begun) / 1000) * LIVE_LIMITS.movesPerSecond);
    expect(answers).toContain(429);
    expect(answers.filter((status) => status === 204).length).toBeLessThanOrEqual(
      LIVE_LIMITS.movesPerSecond + regained,
    );
    // A key lives three heartbeats: the room gives a fresh one at each, and an old one is refused.
    const beat = (await room.until((e) => e.type === "heartbeat")).at(-1);
    expect(beat?.type === "heartbeat" && beat.key !== me.key).toBeTrue();
    await room.close();
    await untilRefused(me.key, board.page.id);
  });

  it("a guest opens the board shared with them alone; another answers as none", async () => {
    const { client, board, other } = await pomelo();
    const { camille } = await guestOn(client, { kind: "board", id: board.id });
    const shared = keep(await openRoom(camille, board.id));
    expect(shared.status).toBe(200);
    const elsewhere = await openRoom(camille, other.id);
    expect(elsewhere.status).toBe(404);
    expect(elsewhere.refusal?.code).toBe("BOARD_NOT_FOUND");
  });

  it("a share withdrawn ends the guest's room with ACCESS_ENDED", async () => {
    await setLiveTimings({ heartbeatMs: 150 });
    const { client, board } = await pomelo();
    const { camille, shareId } = await guestOn(client, { kind: "board", id: board.id });
    const room = keep(await openRoom(camille, board.id));
    const me = await joinedOf(room);
    const withdrawn = await client.send(`/api/v1/shares/${shareId}`, {
      method: "DELETE",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(withdrawn.status).toBe(204);
    expect(await db.select().from(shares)).toHaveLength(0);
    const heard = await room.until((e) => e.type === "ended");
    expect(heard.at(-1)).toEqual({ type: "ended", reason: "ACCESS_ENDED" });
    expect(await room.next()).toBeNull();
    // Its last key lapses within three heartbeats.
    await untilRefused(me.key, board.page.id);
  });
});

describe("live: who reads a board by its public link (BRD-41, BRD-08)", () => {
  const VISITOR = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";

  it("BRD-08: a visitor of the public link is told to those on the board, with no name and nothing of an account, and heard as left", async () => {
    const { client, board } = await pomelo();
    const link = await client.call<Answer<{ token: string }>>(
      `/api/v1/boards/${board.id}/public-link`,
      { enabled: true },
      {},
      "PUT",
    );
    const { token } = link.json.data;
    const mine = keep(await openRoom(client, board.id));
    await joinedOf(mine);
    expect((await postVisit(app, { token, visitor: VISITOR })).status).toBe(204);
    const told = (await mine.until((e) => e.type === "present")).at(-1);
    expect(told).toEqual({
      type: "present",
      person: {
        connection: `v.${VISITOR}`,
        userId: `v.${VISITOR}`,
        name: "",
        image: null,
        visitor: true,
      },
      pageId: null,
    });
    // Leaving the page says so: gone at once, not three heartbeats later.
    expect((await postVisit(app, { token, visitor: VISITOR, leaving: true })).status).toBe(204);
    const left = (await mine.until((e) => e.type === "left")).at(-1);
    expect(left).toEqual({ type: "left", connection: `v.${VISITOR}` });
  });

  it("BRD-08: a visitor's cursor reaches those on the page it reads, never past its own board", async () => {
    const { client, board } = await pomelo();
    const path = `/api/v1/boards/${board.id}/public-link`;
    const link = await client.call<Answer<{ token: string }>>(path, { enabled: true }, {}, "PUT");
    const { token } = link.json.data;
    const mine = keep(await openRoom(client, board.id));
    await joinedOf(mine);
    await postVisit(app, { token, visitor: VISITOR });
    await mine.until((e) => e.type === "present");
    const moved = await postVisitMoves(app, {
      token,
      visitor: VISITOR,
      pageId: board.page.id,
      cursor: { x: 40, y: 60 },
    });
    expect(moved.status).toBe(204);
    const heard = (await mine.until((e) => e.type === "moved")).at(-1);
    expect(heard).toEqual({
      type: "moved",
      connection: `v.${VISITOR}`,
      pageId: board.page.id,
      cursor: { x: 40, y: 60 },
      drag: null,
    });
    // A link turned off moves no one: the token opens no board.
    await client.call(path, { enabled: false }, {}, "PUT");
    const off = await postVisitMoves(app, {
      token,
      visitor: VISITOR,
      pageId: board.page.id,
      cursor: { x: 1, y: 1 },
    });
    expect(off.status).toBe(404);
  });

  it("BRD-08: a visitor under a new name at each move spends its address's budget, not a new one", async () => {
    const moves = Array.from({ length: 900 }, (_, at) =>
      postVisitMoves(app, {
        token: "x".repeat(32),
        visitor: at.toString(16).padStart(32, "0"),
        pageId: crypto.randomUUID(),
        cursor: { x: 1, y: 1 },
      }),
    );
    const statuses = (await Promise.all(moves)).map(({ status }) => status);
    // Ten readers' moves of a second open the budget: each looked its board up, the rest nothing.
    expect(statuses.filter((status) => status === 404).length).toBeGreaterThanOrEqual(300);
    expect(statuses).toContain(429);
  });

  it("a link turned off, a token never given and a name that is no visitor's tell no one", async () => {
    const { client, board } = await pomelo();
    const path = `/api/v1/boards/${board.id}/public-link`;
    const link = await client.call<Answer<{ token: string }>>(path, { enabled: true }, {}, "PUT");
    const { token } = link.json.data;
    // A visitor names itself with letters and digits alone: never a tab's own name in the room.
    const forged = await postVisit(app, { token, visitor: "not a visitor's name!" });
    expect(forged.status).toBe(400);
    await client.call(path, { enabled: false }, {}, "PUT");
    const off = await postVisit(app, { token, visitor: VISITOR });
    expect(off.status).toBe(404);
    expect(((await off.json()) as { code?: string }).code).toBe("BOARD_NOT_FOUND");
    const never = await postVisit(app, { token: "x".repeat(32), visitor: VISITOR });
    expect(never.status).toBe(404);
  });

  it("a link of an archived project neither tells of its visitor nor moves them", async () => {
    const { client, projectId, board } = await pomelo();
    const path = `/api/v1/boards/${board.id}/public-link`;
    const link = await client.call<Answer<{ token: string }>>(path, { enabled: true }, {}, "PUT");
    const { token } = link.json.data;
    await client.send(`/api/v1/projects/${projectId}`, { method: "DELETE" });
    expect((await postVisit(app, { token, visitor: VISITOR })).status).toBe(404);
    const moved = await postVisitMoves(app, {
      token,
      visitor: VISITOR,
      pageId: board.page.id,
      cursor: { x: 1, y: 1 },
    });
    expect(moved.status).toBe(404);
  });
});

describe("live: who plays the prototype is on the board (BRD-73)", () => {
  const VISITOR = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";
  const PLAYER = { connection: `v.${VISITOR}`, userId: `v.${VISITOR}` };

  /** Pomelo's board with a section that holds one screen, a screen on the page itself, and one of another board. */
  async function played() {
    const world = await pomelo();
    const { client, organizationId, projectId, board, other } = world;
    const [around, section] = [zone(), { ...zone(), kind: "section", name: "Achat" }];
    expect(
      (await changes(client, board.page.id, [around, { ...section, parentId: around.id }])).status,
    ).toBe(200);
    startScreensStore();
    await migrateJobs(jobsConnection(), SCREENS_JOBS);
    await startJobSender();
    const link = await insertTestAgentLink(world.userId, organizationId, { projects: [projectId] });
    const screenOf = async (at: Board, path: string, parentNodeId: string | null) => {
      const written = await app.request(`http://localhost/api/v1/boards/${at.id}/screens/${path}`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${link.secret}`,
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        body: JSON.stringify({ html: `<!doctype html><title>${path}</title>` }),
      });
      expect(written.status).toBe(200);
      const { id } = ((await written.json()) as { data: { id: string } }).data;
      await db.update(screens).set({ parentNodeId }).where(eq(screens.id, id));
      return id;
    };
    const [home, help, elsewhere] = [
      await screenOf(board, "home.html", section.id),
      await screenOf(board, "help.html", null),
      await screenOf(other, "home.html", null),
    ];
    await stopJobSender();
    const mine = keep(await openRoom(client, board.id));
    await joinedOf(mine);
    return {
      ...world,
      mine,
      home,
      help,
      elsewhere,
      section: section.id,
      heard: async () => (await mine.until((e) => e.type === "present")).at(-1),
    };
  }

  it("BRD-73: a member's screen is told with their move, and to who opens the board after", async () => {
    const { board, organizationId, mine, home, client } = await played();
    const julian = await memberAs(organizationId, "viewer", "Julian");
    const his = keep(await openRoom(julian.client, board.id));
    const { key, connection } = await joinedOf(his);
    const move = { key, pageId: board.page.id, cursor: null, drag: null, plays: home };
    expect((await postMoves(app, move)).status).toBe(204);
    const told = (await mine.until((e) => e.type === "moved")).at(-1);
    expect(told).toEqual({
      type: "moved",
      connection,
      pageId: board.page.id,
      cursor: null,
      drag: null,
      plays: home,
    });
    // Nothing more is said of it: who arrives later still learns the screen.
    const later = keep(await openRoom(client, board.id));
    await joinedOf(later);
    const present = (await later.until(isPresentUser(julian.person.id))).at(-1);
    expect(present).toMatchObject({ pageId: board.page.id, plays: home });
  });

  it("BRD-73: a visitor of the public link is told with the screen they play, of that board alone", async () => {
    const { client, board, home, elsewhere, heard } = await played();
    const link = await client.call<Answer<{ token: string }>>(
      `/api/v1/boards/${board.id}/public-link`,
      { enabled: true },
      {},
      "PUT",
    );
    const { token } = link.json.data;
    expect((await postVisit(app, { token, visitor: VISITOR, plays: home })).status).toBe(204);
    expect(await heard()).toEqual({
      type: "present",
      person: { ...PLAYER, name: "", image: null, visitor: true },
      pageId: board.page.id,
      plays: home,
    });
    // A screen the link does not show is not named, and the answer says nothing of it.
    const forged = await postVisit(app, { token, visitor: VISITOR, plays: elsewhere });
    expect(forged.status).toBe(204);
    const told = await heard();
    expect(told).toMatchObject({ person: PLAYER, pageId: null });
    expect(told).not.toHaveProperty("plays");
  });

  it("BRD-73: a published prototype's player is told with a screen of its section alone, and no one once it is cut", async () => {
    const { client, board, home, help, section, mine, heard } = await played();
    const made = await client.call<Answer<{ id: string; token: string }>>(
      `/api/v1/boards/${board.id}/publications`,
      { name: "Achat", pageId: board.page.id, sectionId: section },
      { "idempotency-key": crypto.randomUUID() },
    );
    expect(made.status).toBe(201);
    const { id, token } = made.json.data;
    expect((await postVisit(app, { token, visitor: VISITOR, plays: home })).status).toBe(204);
    expect(await heard()).toMatchObject({ person: PLAYER, pageId: board.page.id, plays: home });
    expect((await postVisit(app, { token, visitor: VISITOR, plays: help })).status).toBe(204);
    expect(await heard()).not.toHaveProperty("plays");
    // Its address plays, and never moves a cursor on the board.
    const cursor = { token, visitor: VISITOR, pageId: board.page.id, cursor: { x: 1, y: 1 } };
    expect((await postVisitMoves(app, cursor)).status).toBe(404);
    expect((await postVisit(app, { token, visitor: VISITOR, leaving: true })).status).toBe(204);
    expect((await mine.until((e) => e.type === "left")).at(-1)).toEqual({
      type: "left",
      connection: PLAYER.connection,
    });
    await client.send(`/api/v1/publications/${id}`, { method: "DELETE" });
    expect((await postVisit(app, { token, visitor: VISITOR, plays: home })).status).toBe(404);
  });
});

/** The room's key answers 404 once the room is gone, as soon as its leaving is seen. */
async function untilRefused(key: string, pageId: string) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const answer = await postMoves(app, { key, pageId, cursor: null, drag: null });
    if (answer.status === 404) return;
    if (Date.now() > deadline) throw new Error(`the key still answers ${answer.status}`);
    await Bun.sleep(25);
  }
}

describe("live: a board's changes reach all on it (BRD-07, PRJ-03)", () => {
  it("BRD-07: a batch reaches every member's open board within 2 seconds, and a guest's only for the board shared", async () => {
    const { client, projectId, board, other, organizationId } = await pomelo();
    const julian = await memberAs(organizationId, "viewer", "Julian");
    const { camille } = await guestOn(client, { kind: "board", id: board.id });
    const member = keep(await openChanges(julian.client));
    const guest = keep(await openChanges(camille));
    expect(await member.next()).toEqual({ type: "ready" });
    expect(await guest.next()).toEqual({ type: "ready" });
    // A batch on the board the guest does not have: the member hears it, the guest does not.
    await changes(client, other.page.id, [zone()]);
    await within(
      2000,
      member.until((e) => announces(e, "page.changed", other.page.id)),
    );
    const sent = performance.now();
    await changes(client, board.page.id, [zone()]);
    const forMember = await within(
      2000,
      member.until((e) => announces(e, "page.changed", board.page.id)),
    );
    const heard = await within(
      2000,
      guest.until((e) => announces(e, "page.changed", board.page.id)),
    );
    const before = heard.value.slice(0, -1);
    expect(
      before.some((e: RealtimeEvent) => announces(e, "page.changed", other.page.id)),
    ).toBeFalse();
    expect(JSON.stringify(heard.value)).not.toContain(other.page.id);
    // It says on which board, so a tab that shows another reads nothing again.
    expect(forMember.value.at(-1)).toMatchObject({
      changes: [{ action: "page.changed", boards: [{ id: board.id, projectId }] }],
    });
    process.stdout.write(
      `live: page.changed heard ${(performance.now() - sent).toFixed(1)} ms after the batch was sent (member at ${forMember.tookMs.toFixed(1)} ms)\n`,
    );
  });

  it("PRJ-03: a project's logo changed reaches a viewer and a guest of one of its boards", async () => {
    const { client, projectId, projectRevision, board, organizationId } = await pomelo();
    const julian = await memberAs(organizationId, "viewer", "Julian");
    const { camille } = await guestOn(client, { kind: "board", id: board.id });
    const viewer = keep(await openChanges(julian.client));
    const guest = keep(await openChanges(camille));
    await viewer.next();
    await guest.next();
    const changed = await client.patch(
      `/api/v1/projects/${projectId}`,
      { logo: { color: "#1971c2" } },
      projectRevision,
    );
    expect(changed.status).toBe(200);
    await within(
      2000,
      viewer.until((e) => announces(e, "project.logo_changed", projectId)),
    );
    await within(
      2000,
      guest.until((e) => announces(e, "project.logo_changed", projectId)),
    );
  });

  it("a guest hears that the board shared with them was deleted, and its page", async () => {
    const { client, board } = await pomelo();
    const { camille } = await guestOn(client, { kind: "board", id: board.id });
    const guest = keep(await openChanges(camille));
    await guest.next();
    const second = await client.call<Answer<{ id: string }>>(`/api/v1/boards/${board.id}/pages`, {
      name: "Tablette",
      position: 1,
    });
    expect(
      (
        await within(
          2000,
          guest.until((e) => announces(e, "page.created", second.json.data.id)),
        )
      ).value.some((e) => announces(e, "page.created", second.json.data.id)),
    ).toBeTrue();
    const pageGone = await client.send(`/api/v1/pages/${second.json.data.id}`, {
      method: "DELETE",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(pageGone.status).toBe(204);
    expect(
      (
        await within(
          2000,
          guest.until((e) => announces(e, "page.archived", second.json.data.id)),
        )
      ).value.some((e) => announces(e, "page.archived", second.json.data.id)),
    ).toBeTrue();
    const gone = await client.send(`/api/v1/boards/${board.id}`, {
      method: "DELETE",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(gone.status).toBe(204);
    expect(
      (
        await within(
          2000,
          guest.until((e) => announces(e, "board.archived", board.id)),
        )
      ).value.some((e) => announces(e, "board.archived", board.id)),
    ).toBeTrue();
  });

  it("SHR-07: a guest hears of a file sent to the board shared with them, and nothing of one sent to another", async () => {
    startScreensStore();
    const { client, projectId, board, other } = await pomelo();
    const { camille } = await guestOn(client, { kind: "board", id: board.id });
    const guest = keep(await openChanges(camille));
    await guest.next();
    const sent = async (boardId: string) => {
      const answer = await client.call(
        `/api/v1/boards/${boardId}/files`,
        { mediaType: "image/png", data: Buffer.from(ONE_PIXEL_PNG).toString("base64") },
        { "idempotency-key": crypto.randomUUID() },
      );
      expect(answer.status).toBe(201);
    };
    await sent(other.id);
    await sent(board.id);
    const { value } = await within(
      2000,
      guest.until((e) => announces(e, "file.added")),
    );
    // The first they hear is their own board's, its row unnamed.
    expect(value.filter((e) => e.type === "changed")).toEqual([
      {
        type: "changed",
        changes: [{ action: "file.added", ids: null, boards: [{ id: board.id, projectId }] }],
      },
    ]);
  });

  it("a guest hears nothing of a project they have nothing of", async () => {
    const { client, board } = await pomelo();
    const { camille } = await guestOn(client, { kind: "board", id: board.id });
    const guest = keep(await openChanges(camille));
    await guest.next();
    const elsewhere = await client.call<Answer<{ id: string; revision: number }>>(
      "/api/v1/projects",
      { name: "Dovetail", logo: { color: "#0b8a6a" } },
    );
    const renamed = await client.patch(
      `/api/v1/projects/${elsewhere.json.data.id}`,
      { name: "Dovetail 2" },
      elsewhere.json.data.revision,
    );
    expect(renamed.status).toBe(200);
    // Then a change they do hear, so the one before had its chance to arrive.
    await changes(client, board.page.id, [zone()]);
    const heard = await within(
      2000,
      guest.until((e) => announces(e, "page.changed", board.page.id)),
    );
    expect(JSON.stringify(heard.value)).not.toContain(elsewhere.json.data.id);
  });
});

describe("live: a person's context (agents' `context` tool)", () => {
  it("keeps the page open, the selection and the view of a person's own board for their agents alone, the selection shown to those on it", async () => {
    const { client, board, organizationId, userId } = await pomelo();
    const organization = { id: organizationId };
    const user = { id: userId };
    const julian = await memberAs(organization.id, "editor", "Julian");
    const watching = keep(await openRoom(julian.client, board.id));
    await joinedOf(watching);
    const mine = keep(await openRoom(client, board.id));
    const me = await joinedOf(mine);
    const selected = crypto.randomUUID();
    const context = { selection: [selected], view: { x: -40, y: 10, w: 1440, h: 900 } };
    await postMoves(app, {
      key: me.key,
      pageId: board.page.id,
      cursor: { x: 5, y: 5 },
      drag: null,
      context,
    });
    await until(
      "the context is kept",
      async () => (await contextOf(await callerOf(user.id, organization.id))) !== null,
    );
    expect(await contextOf(await callerOf(user.id, organization.id))).toEqual({
      boardId: board.id,
      pageId: board.page.id,
      ...context,
    });
    // Nobody else's: Julian's own is none, another organization's grant reads none.
    expect(await contextOf(await callerOf(julian.person.id, organization.id))).toBeNull();
    expect(await contextOf(await callerOf(user.id, crypto.randomUUID()))).toBeNull();
    // The selection is carried to the others on the board, drawn in this person's colour (BRD-08,
    // the owner's call of 2026-12-11); the context itself stays their own agents'.
    const heard = await watching.until((e) => e.type === "moved" && e.selection !== undefined);
    expect(heard.at(-1)).toMatchObject({ selection: [selected] });
    // Gone with the room.
    await mine.close();
    await until(
      "the context leaves with its room",
      async () => (await contextOf(await callerOf(user.id, organization.id))) === null,
    );
  });
});

describe("live: an agent link's room, a listener (§5)", () => {
  /** Nathaniel's folder link over Pomelo, and Julian's tab, a viewer, on the same board. */
  async function folder() {
    const world = await pomelo();
    const link = await insertTestAgentLink(world.userId, world.organizationId, {
      projects: [world.projectId],
    });
    return { ...world, link };
  }
  const ended = (room: Heard<LiveEvent>) => room.until((e) => e.type === "ended");

  it("a bearer's room announces nothing: no presence heard by the others, no key, no context written", async () => {
    await setLiveTimings({ heartbeatMs: 150 });
    const { board, organizationId, link } = await folder();
    const julian = await memberAs(organizationId, "viewer", "Julian");
    const his = keep(await openRoom(julian.client, board.id));
    await joinedOf(his);
    const agent = keep(await openAgentRoom(app, link.secret, board.id));
    expect(agent.status).toBe(200);
    const joined = await agent.next();
    expect(joined).toMatchObject({ type: "joined", key: null });
    const beat = (await agent.until((e) => e.type === "heartbeat")).at(-1);
    expect(beat).toEqual({ type: "heartbeat", key: null });
    // Julian hears his own heartbeats, never the folder arriving.
    const heard = await his.until((e) => e.type === "heartbeat");
    await his.until((e) => e.type === "heartbeat");
    expect(heard.filter((e) => e.type === "present")).toEqual([]);
    expect(await db.select().from(liveContext)).toEqual([]);
  });

  it("a CLI's rooms leave the person's eight: eight tabs open, a link's room still opens", async () => {
    const { client, board, link } = await folder();
    for (let i = 0; i < 8; i++) expect(keep(await openRoom(client, board.id)).status).toBe(200);
    expect((await openRoom(client, board.id)).status).toBe(429);
    expect(keep(await openAgentRoom(app, link.secret, board.id)).status).toBe(200);
  });

  it("a person's links stop at their own eight rooms, counted across all their links, and leave their tabs", async () => {
    const { client, board, userId, organizationId, projectId, link } = await folder();
    const other = await insertTestAgentLink(userId, organizationId, { projects: [projectId] });
    for (let i = 0; i < 8; i++) {
      const secret = i % 2 === 0 ? link.secret : other.secret;
      expect(keep(await openAgentRoom(app, secret, board.id)).status).toBe(200);
    }
    const ninth = await openAgentRoom(app, other.secret, board.id);
    expect(ninth.status).toBe(429);
    expect(ninth.refusal?.code).toBe("RATE_LIMITED");
    expect(keep(await openRoom(client, board.id)).status).toBe(200);
  });

  it("an agent's narrowed scope ends its room and not its person's tab", async () => {
    await setLiveTimings({ heartbeatMs: 150 });
    const { client, board, other, link, organizationId, projectId } = await folder();
    const tab = keep(await openRoom(client, board.id));
    await joinedOf(tab);
    const agent = keep(await openAgentRoom(app, link.secret, board.id));
    await agent.next();
    await db.delete(agentLinkScope).where(eq(agentLinkScope.agentLinkId, link.id));
    await db.insert(agentLinkScope).values({
      organizationId,
      agentLinkId: link.id,
      projectId,
      boardId: other.id,
    });
    expect((await ended(agent)).at(-1)).toEqual({ type: "ended", reason: "ACCESS_ENDED" });
    // The person's tab beats on: its access is cached apart from its link's.
    await tab.until((e) => e.type === "heartbeat");
    await tab.until((e) => e.type === "heartbeat");
  });

  it("a revoked link's room ends with ACCESS_ENDED (AGT-06)", async () => {
    await setLiveTimings({ heartbeatMs: 150 });
    const { board, link } = await folder();
    const agent = keep(await openAgentRoom(app, link.secret, board.id));
    await agent.next();
    await db.update(agentLinks).set({ revokedAt: new Date() }).where(eq(agentLinks.id, link.id));
    expect((await ended(agent)).at(-1)).toEqual({ type: "ended", reason: "ACCESS_ENDED" });
    expect(await agent.next()).toBeNull();
  });

  it("a banned person's agent room ends with ACCESS_ENDED", async () => {
    await setLiveTimings({ heartbeatMs: 150 });
    const { board, link, userId } = await folder();
    const agent = keep(await openAgentRoom(app, link.secret, board.id));
    await agent.next();
    await db.update(userTable).set({ banned: true }).where(eq(userTable.id, userId));
    expect((await ended(agent)).at(-1)).toEqual({ type: "ended", reason: "ACCESS_ENDED" });
  });

  it("a link's room hears another writer's PUT of a screen of its board, with its path and hash, after its commit", async () => {
    // A frame long enough that the writer's request has committed before it is sent.
    await setLiveTimings({ frameMs: 200 });
    startScreensStore();
    await migrateJobs(jobsConnection(), SCREENS_JOBS);
    await startJobSender();
    const { board, link, userId, organizationId, projectId } = await folder();
    const writer = await insertTestAgentLink(userId, organizationId, { projects: [projectId] });
    const agent = keep(await openAgentRoom(app, link.secret, board.id));
    expect((await agent.next())?.type).toBe("joined");
    const write = (html: string) =>
      app.request(`http://localhost/api/v1/boards/${board.id}/screens/probe.html`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${writer.secret}`,
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        body: JSON.stringify({ html }),
      });
    const page = (words: string) =>
      `<!doctype html><title>Probe</title><h1>Probe</h1><p>${words}</p>`;
    const written = await write(page("One"));
    expect(written.status).toBe(200);
    const { id, sha256 } = ((await written.json()) as { data: { id: string; sha256: string } })
      .data;
    const heard = await within(
      4000,
      agent.until((e) => e.type === "changed"),
    );
    expect(heard.value.at(-1)).toEqual({
      type: "changed",
      subject: "screen",
      path: "probe.html",
      sha256,
      written: { screenId: id, sha256, at: null },
    });
    // BRD-74: written again, the element that holds all that changed, for the boards to go to.
    expect((await write(page("Two"))).status).toBe(200);
    const again = await within(
      4000,
      agent.until((e) => e.type === "changed"),
    );
    expect(again.value.at(-1)).toMatchObject({ written: { screenId: id, at: 2 } });
    await stopJobSender();
  });

  it("a link of a former membership ends its room: its member_id no longer the person's", async () => {
    await setLiveTimings({ heartbeatMs: 150 });
    const { board, link } = await folder();
    const agent = keep(await openAgentRoom(app, link.secret, board.id));
    await agent.next();
    await db.update(agentLinks).set({ memberId: null }).where(eq(agentLinks.id, link.id));
    expect((await ended(agent)).at(-1)).toEqual({ type: "ended", reason: "ACCESS_ENDED" });
  });
});

describe("live: a room across instances and within a notify", () => {
  it("takes a move on an instance that holds no room of it: the key alone names the tab", async () => {
    const { client, board, organizationId, userId } = await pomelo();
    const julian = await memberAs(organizationId, "editor", "Julian");
    const watching = keep(await openRoom(julian.client, board.id));
    await joinedOf(watching);
    const mine = keep(await openRoom(client, board.id));
    const me = await joinedOf(mine);
    await watching.until(isPresentUser(userId));
    // Signed as another instance signs it, for the same tab: no room of this one is read.
    const key = roomKey(
      {
        connection: me.connection,
        boardId: board.id,
        organizationId,
        userId,
        expiresAt: Date.now() + 60_000,
      },
      process.env.BETTER_AUTH_SECRET ?? "",
    );
    expect(key).not.toBe(me.key);
    const moved = await postMoves(app, {
      key,
      pageId: board.page.id,
      cursor: { x: 7, y: 8 },
      drag: null,
    });
    expect(moved.status).toBe(204);
    expect((await watching.until((e) => e.type === "moved")).at(-1)).toMatchObject({
      connection: me.connection,
      cursor: { x: 7, y: 8 },
    });
    const forged = await postMoves(app, {
      key: roomKey(
        {
          connection: me.connection,
          boardId: board.id,
          organizationId,
          userId,
          expiresAt: Date.now() + 60_000,
        },
        "another deployment's secret, 64 characters long or so, never this one's",
      ),
      pageId: board.page.id,
      cursor: null,
      drag: null,
    });
    expect(forged.status).toBe(404);
  });

  it("reads a tab's context from any instance: written by one, its room on another, gone with it", async () => {
    const { client, board, organizationId, userId } = await pomelo();
    const mine = keep(await openRoom(client, board.id));
    const me = await joinedOf(mine);
    // A second instance takes the move: it holds no room of this board, nor listens to it.
    const other = new Rooms({ heartbeatMs: 10_000, frameMs: 16 });
    const view = { x: 3, y: 4, w: 100, h: 50 };
    postMovesOn(
      {
        key: me.key,
        pageId: board.page.id,
        cursor: null,
        drag: null,
        context: { selection: [], view },
      },
      other,
    );
    // And a third, with no tab at all, reads it.
    await until(
      "the context is read",
      async () => (await contextOf(await callerOf(userId, organizationId)))?.view.x === 3,
    );
    await mine.close();
    await until(
      "the context leaves with the room",
      async () => (await contextOf(await callerOf(userId, organizationId))) === null,
    );
    await other.settle();
  });

  it("forgets a context no tab refreshed for three heartbeats, its instance stopped", async () => {
    const { client, board, organizationId, userId } = await pomelo();
    const mine = keep(await openRoom(client, board.id));
    const me = await joinedOf(mine);
    await postMoves(app, {
      key: me.key,
      pageId: board.page.id,
      cursor: null,
      drag: null,
      context: { selection: [], view: { x: 0, y: 0, w: 10, h: 10 } },
    });
    await until(
      "the context is kept",
      async () => (await contextOf(await callerOf(userId, organizationId))) !== null,
    );
    // As an instance that died leaves it: nobody touches it, nobody deletes it.
    await db.update(liveContext).set({ refreshedAt: sql`now() - interval '31 seconds'` });
    expect(await contextOf(await callerOf(userId, organizationId))).toBeNull();
  });

  it("drops a lone tab's context with its room, though the room stops listening at once", async () => {
    const { client, board, organizationId, userId } = await pomelo();
    const mine = keep(await openRoom(client, board.id));
    const me = await joinedOf(mine);
    await postMoves(app, {
      key: me.key,
      pageId: board.page.id,
      cursor: null,
      drag: null,
      context: { selection: [], view: { x: 0, y: 0, w: 10, h: 10 } },
    });
    await until(
      "the context is kept",
      async () => (await contextOf(await callerOf(userId, organizationId))) !== null,
    );
    await mine.close();
    await until(
      "the context leaves with the room",
      async () => (await contextOf(await callerOf(userId, organizationId))) === null,
    );
  });

  it("listens again after a failed LISTEN, so the room is never left deaf", async () => {
    const rooms = new Rooms({ heartbeatMs: 10_000, frameMs: 16 });
    let tries = 0;
    const hear: { to: ((payload: string) => void) | null } = { to: null };
    const listener = {
      listen: async (_channel: string, onNotify: (payload: string) => void) => {
        tries++;
        if (tries === 1) throw new Error("the listening connection refused");
        hear.to = onNotify;
        return { unlisten: async () => undefined };
      },
      end: async () => undefined,
    };
    const heardHere: LiveEvent[] = [];
    const tab = (id: string) => ({
      id,
      agentLinkId: null,
      boardId: "b",
      organizationId: "o",
      person: { connection: id, userId: `u-${id}`, name: id, image: null },
      listener,
      pageId: null,
      push: (event: LiveEvent) => heardHere.push(event),
      end: () => undefined,
    });
    await rooms.join(tab("a"));
    expect(tries).toBe(2);
    hear.to?.(JSON.stringify([["l", "someone"]]));
    expect(heardHere).toEqual([{ type: "left", connection: "someone" }]);
    await rooms.settle();
  });

  it("reads a person's access once a heartbeat, however many of their tabs ask", async () => {
    const rooms = new Rooms({ heartbeatMs: 10_000, frameMs: 16 });
    let reads = 0;
    const read = async () => {
      reads++;
      return "edit";
    };
    await Promise.all([1, 2, 3].map(() => rooms.accessOnce("b", "u", null, read)));
    expect(reads).toBe(1);
    await rooms.accessOnce("other-board", "u", null, read);
    expect(reads).toBe(2);
  });

  it("keys a link's cached access by its reach: neither its person's tab nor another link reads it", async () => {
    const rooms = new Rooms({ heartbeatMs: 10_000, frameMs: 16 });
    const asked: string[] = [];
    const read = (who: string) => async () => {
      asked.push(who);
      return who === "link" ? null : "edit";
    };
    expect(await rooms.accessOnce("b", "u", "link-1", read("link"))).toBeNull();
    expect(await rooms.accessOnce("b", "u", null, read("person"))).toBe("edit");
    expect(await rooms.accessOnce("b", "u", "link-2", read("other"))).toBe("edit");
    expect(asked).toEqual(["link", "person", "other"]);
  });

  it("carries the largest present, drag and change the app can hold through a real notify", async () => {
    const { client, board, organizationId, userId } = await pomelo();
    // As an OAuth profile writes it, past the profile form's bounds: Google's and GitHub's name
    // and picture reach the user row unchecked.
    const email = "julian@test.dev";
    const julian = await insertTestUser({
      email,
      name: "Ju\u0001".repeat(LIMITS.personName),
      image: `https://lh3.googleusercontent.com/a/${"x".repeat(4 * LIMITS.imageUrl)}`,
    });
    await addTestMember(organizationId, julian.id, "editor");
    const his = await signedIn(app, email);
    await his.call("/api/auth/organization/set-active", { organizationId });
    const mine = keep(await openRoom(client, board.id));
    const me = await joinedOf(mine);
    const theirs = keep(await openRoom(his, board.id));
    await joinedOf(theirs);
    const present = (await within(3000, mine.until(isPresentUser(julian.id)))).value.at(-1);
    // His name cut to its bound, his picture dropped for initials: his presence still arrives.
    expect(present).toMatchObject({
      person: {
        name: "Ju\u0001".repeat(LIMITS.personName).slice(0, LIMITS.personName),
        image: null,
      },
    });
    await within(3000, theirs.until(isPresentUser(userId)));
    const big = -1.2345678901234568e-300;
    const ids = Array.from({ length: LIVE_LIMITS.dragIds }, () => crypto.randomUUID());
    const moved = await postMoves(app, {
      key: me.key,
      pageId: board.page.id,
      cursor: { x: big, y: big },
      drag: { ids, dx: big, dy: big },
    });
    expect(moved.status).toBe(204);
    const drag = (
      await within(
        3000,
        theirs.until((e) => e.type === "moved"),
      )
    ).value.at(-1);
    expect(drag).toMatchObject({ drag: { ids } });
    const path = `assets/${"a".repeat(101)}.woff2`;
    currentRooms().fileChanged(board.id, { subject: "asset", path, sha256: "f".repeat(64) });
    const changed = (
      await within(
        3000,
        mine.until((e) => e.type === "changed"),
      )
    ).value.at(-1);
    expect(changed).toMatchObject({ path });
  });

  it("keeps the largest item of each kind the bounds allow under 7000 bytes, a notify's 8000 with a margin", () => {
    const sizeOf = (item: Parameters<typeof packed>[0][number]) => {
      const payloads = packed([item]);
      expect(payloads).toHaveLength(1);
      return new TextEncoder().encode(payloads[0]).length;
    };
    // The longest a double prints within the coordinates' bounds.
    const big = -1.2345678901234568e-300;
    const connection = "c".repeat(16);
    const pageId = crypto.randomUUID();
    const move = sizeOf([
      "m",
      {
        connection,
        pageId,
        cursor: { x: big, y: big },
        drag: {
          ids: Array.from({ length: LIVE_LIMITS.dragIds }, () => crypto.randomUUID()),
          dx: big,
          dy: big,
        },
        plays: crypto.randomUUID(),
      },
    ]);
    // An OAuth profile's name and picture, unbounded, each character the most JSON writes for it.
    const user = (name: string, image: string) => ({ id: "u".repeat(64), name, image });
    const presents = [
      user("\u0001".repeat(10_000), `https://lh3.googleusercontent.com/${"x".repeat(20_000)}`),
      user("\ud800".repeat(10_000), `https://a.dev/${"x".repeat(LIMITS.imageUrl - 14)}`),
      user("😀".repeat(10_000), `https://a.dev/${"\u0001".repeat(100)}`),
    ].map((person) =>
      sizeOf(["p", { person: roomPerson(connection, person), pageId, plays: pageId }]),
    );
    // The longest path a synced folder names: an asset's, a screen's or a part's.
    const changed = [
      `assets/${"a".repeat(101)}.woff2`,
      `${"a".repeat(121)}.html`,
      `parts/${"a".repeat(61)}.html`,
    ].map((path) => sizeOf(["c", { subject: "asset", path, sha256: "f".repeat(64) }]));
    expect(Math.max(move, ...presents, ...changed)).toBeLessThanOrEqual(7000);
  });
});

/** The caller a service sees for `userId` in `organizationId`, as `requireCaller()` resolves one. */
async function callerOf(userId: string, organizationId: string) {
  const [row] = await db.select().from(userTable).where(eq(userTable.id, userId));
  if (!row) throw new Error("no such user");
  return testCaller(row as unknown as TestUser, organizationId);
}

async function until(what: string, condition: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 5000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await Bun.sleep(20);
  }
}

/** The API as a deploy runs it, a process of its own on this database, and what it logged once stopped. */
async function anotherServer() {
  const free = [0, 1].map(() => Bun.serve({ port: 0, fetch: () => new Response() }));
  const [port, screensPort] = free.map((one) => String(one.port));
  await Promise.all(free.map((one) => one.stop(true)));
  const server = Bun.spawn([process.execPath, join(import.meta.dir, "../../../src/index.ts")], {
    env: {
      ...process.env,
      DATABASE_URL: POSTGRES_URL,
      PORT: port,
      SCREENS_PORT: screensPort,
      SHUTDOWN_DRAIN_MS: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const logged = Promise.all([server.stdout, server.stderr].map((out) => new Response(out).text()));
  const at = `http://localhost:${port}`;
  const answers = () =>
    fetch(`${at}/health`).then(
      ({ ok }) => ok,
      () => false,
    );
  while (!(await answers())) {
    if (server.exitCode !== null) throw new Error((await logged).join("\n"));
    await Bun.sleep(20);
  }
  return {
    at,
    async stop() {
      server.kill("SIGTERM");
      const status = await server.exited;
      return { status, logged: (await logged).join("\n") };
    },
  };
}

describe("live: a server that stops, as each deploy does", () => {
  it("BRD-08: its tabs are heard as left by those on another, and nothing of it fails", async () => {
    const { client, organizationId, board } = await pomelo();
    const julian = await memberAs(organizationId, "editor", "Julian");
    const here = keep(await openRoom(julian.client, board.id));
    await joinedOf(here);
    const server = await anotherServer();
    const left = new AbortController();
    const there = keep(
      await heard<LiveEvent>(
        await fetch(`${server.at}/api/v1/boards/${board.id}/live`, {
          method: "POST",
          headers: {
            cookie: client.cookieHeader(),
            origin: process.env.BETTER_AUTH_URL ?? "",
            "content-type": "application/json",
            "sec-fetch-site": "same-origin",
          },
          body: "{}",
          signal: left.signal,
        }),
        left,
      ),
    );
    const { connection } = await joinedOf(there);
    await here.until((event) => event.type === "present" && event.person.connection === connection);

    const { status, logged } = await server.stop();
    expect(status).toBe(0);
    expect(logged).not.toMatch(/could not/);
    await within(
      1000,
      here.until((event) => event.type === "left" && event.connection === connection),
    );
  });
});

describeIsolation(liveIsolation);
