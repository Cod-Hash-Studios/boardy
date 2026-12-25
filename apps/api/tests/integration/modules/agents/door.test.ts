import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { RouteEntry } from "@app/types";
import { and, eq } from "drizzle-orm";
import {
  agentLinks,
  auditLog,
  boardPages,
  boards,
  member,
  projects,
  session,
  shares,
  throttleBucket,
  user,
} from "../../../../src/db/schema";
import { refusingDoor } from "../../../../src/modules/auth";
import { AGENT_DOOR, agentAllowed } from "../../../../src/modules/routing";
import { expectFail, expectSuccess } from "../../../helpers/assertions";
import { clearTestUser, setTestUser, useRealAuth } from "../../../helpers/auth-mock";
import { db, resetDb } from "../../../helpers/db";
import {
  addTestMember,
  createTestSession,
  insertTestAgentLink,
  insertTestOrganization,
  insertTestUser,
  removeMembership,
  type TestOrganization,
  type TestUser,
  testAgentSecret,
  testCaller,
} from "../../../helpers/factories";
import { signUpWithOrganization } from "../../../helpers/real-auth";
import { DELETE, GET, PATCH, POST, withAgent, withAuth } from "../../../helpers/request";
import { createTestApp } from "../../../helpers/test-app";

/**
 * The agent door's plants: a bearer turned into its
 * person's caller, narrowed by its scope, refused in every other spelling and state. The route it
 * reads through is `GET /api/v1/boards/{id}`.
 */
const app = createTestApp();

const BEARER = 'Bearer realm="api"';

interface World {
  alice: TestUser;
  org: TestOrganization;
  /** Pomelo, its boards Maquettes app and Site; Dovetail, its board Accueil. */
  pomelo: string;
  maquettes: string;
  site: string;
  dovetail: string;
  accueil: string;
}

async function board(organizationId: string, projectId: string, name: string): Promise<string> {
  const [row] = await db
    .insert(boards)
    .values({ organizationId, projectId, name })
    .returning({ id: boards.id });
  if (!row) throw new Error("no board");
  await db
    .insert(boardPages)
    .values({ organizationId, boardId: row.id, name: "Page 1", position: 0 });
  return row.id;
}

async function project(organizationId: string, name: string): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({ organizationId, name, logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  if (!row) throw new Error("no project");
  return row.id;
}

async function world(role: "owner" | "viewer" | "guest" = "owner"): Promise<World> {
  const alice = await insertTestUser({ name: "Alice" });
  const org = await insertTestOrganization(alice.id, role);
  const pomelo = await project(org.id, "Pomelo");
  const dovetail = await project(org.id, "Dovetail");
  return {
    alice,
    org,
    pomelo,
    maquettes: await board(org.id, pomelo, "Maquettes app"),
    site: await board(org.id, pomelo, "Site"),
    dovetail,
    accueil: await board(org.id, dovetail, "Accueil"),
  };
}

const read = (id: string, secret: string) => GET(app, `/api/v1/boards/${id}`, withAgent(secret));

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

describe("a bearer becomes its person's caller", () => {
  it("reads a board of its scope as its person reads it", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    const { status, json } = await read(w.maquettes, link.secret);
    expect(status).toBe(200);
    expectSuccess<{ id: string; myAccess: string }>(json);
    expect(json.data).toMatchObject({ id: w.maquettes, myAccess: "edit" });
  });

  it("is looked up by the SHA-256 of its token alone: an unknown token of the strict form answers 401", async () => {
    const w = await world();
    await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    const { status, json, raw } = await read(w.maquettes, testAgentSecret());
    expect(status).toBe(401);
    expectFail(json, "UNAUTHORIZED");
    expect(raw.headers.get("www-authenticate")).toBe(BEARER);
  });

  it("a revoked link answers 401 AGENT_LINK_REVOKED with the bearer's challenge", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, {
      boards: [w.maquettes],
      revokedAt: new Date(),
    });
    const { status, json, raw } = await read(w.maquettes, link.secret);
    expect(status).toBe(401);
    expectFail(json, "AGENT_LINK_REVOKED");
    expect(raw.headers.get("www-authenticate")).toBe(BEARER);
  });

  it("a banned person's link answers 403 ACCOUNT_BANNED, as their session would", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    await db.update(user).set({ banned: true }).where(eq(user.id, w.alice.id));
    const { status, json } = await read(w.maquettes, link.secret);
    expect(status).toBe(403);
    expectFail(json, "ACCOUNT_BANNED");
  });

  it("a person no longer a member: 403 FORBIDDEN", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    await removeMembership(w.alice.id, w.org.id);
    const { status, json } = await read(w.maquettes, link.secret);
    expect(status).toBe(403);
    expectFail(json, "FORBIDDEN");
  });

  it("a member removed then invited again gets no old link back: its member_id is not theirs now", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    await removeMembership(w.alice.id, w.org.id);
    await addTestMember(w.org.id, w.alice.id, "owner");
    const [row] = await db.select().from(agentLinks).where(eq(agentLinks.id, link.id));
    expect(row?.memberId).toBeNull();
    const { status, json } = await read(w.maquettes, link.secret);
    expect(status).toBe(401);
    expectFail(json, "AGENT_LINK_REVOKED");
  });

  it("a link whose member_id names another membership than the person's current one answers 401", async () => {
    const w = await world();
    const bob = await insertTestUser();
    await addTestMember(w.org.id, bob.id, "editor");
    const [bobs] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, bob.id), eq(member.organizationId, w.org.id)));
    const link = await insertTestAgentLink(w.alice.id, w.org.id, {
      boards: [w.maquettes],
      memberId: bobs?.id ?? null,
    });
    const { status, json } = await read(w.maquettes, link.secret);
    expect(status).toBe(401);
    expectFail(json, "AGENT_LINK_REVOKED");
  });

  it("records its use at most once a minute, outside the link's revision", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    expect((await read(w.maquettes, link.secret)).status).toBe(200);
    const [first] = await db.select().from(agentLinks).where(eq(agentLinks.id, link.id));
    expect(first?.lastUsedAt).not.toBeNull();
    expect((await read(w.maquettes, link.secret)).status).toBe(200);
    const [second] = await db.select().from(agentLinks).where(eq(agentLinks.id, link.id));
    expect(second?.lastUsedAt?.getTime()).toBe(first?.lastUsedAt?.getTime() ?? -1);
    expect(second?.revision).toBe(1);
  });
});

describe("the reach: the person's access narrowed by the scope", () => {
  it("a board's link reaches that board alone, not its project's others nor another project (AGT-10)", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    expect((await read(w.maquettes, link.secret)).status).toBe(200);
    for (const outside of [w.site, w.accueil]) {
      const { status, json } = await read(outside, link.secret);
      expect(status).toBe(404);
      expectFail(json, "BOARD_NOT_FOUND");
    }
  });

  it("a project's link reaches each of its boards, and no other project's", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { projects: [w.pomelo] });
    expect((await read(w.maquettes, link.secret)).status).toBe(200);
    expect((await read(w.site, link.secret)).status).toBe(200);
    expect((await read(w.accueil, link.secret)).status).toBe(404);
  });

  it("a link on its person's whole account makes a folder; one opened on some projects makes none", async () => {
    // 14/12/2026: an agent manages what its person may in the organization, folders included.
    const w = await world();
    const folder = (name: string) => ({ name, logo: { color: "#ff7a45" } });
    const whole = await insertTestAgentLink(w.alice.id, w.org.id, { whole: true });
    const made = await POST<{ data: { id: string; name: string } }>(
      app,
      "/api/v1/projects",
      folder("Canopy"),
      withAgent(whole.secret),
    );
    expect(made.status).toBe(201);
    expect(made.json.data.name).toBe("Canopy");
    const narrow = await insertTestAgentLink(w.alice.id, w.org.id, { projects: [w.pomelo] });
    const refused = await POST(app, "/api/v1/projects", folder("Autre"), withAgent(narrow.secret));
    expect(refused.status).toBe(403);
    expect(
      (await db.select({ name: projects.name }).from(projects)).map((row) => row.name).sort(),
    ).toEqual(["Canopy", "Dovetail", "Pomelo"]);
  });

  it("the person's access narrowed narrows the agent's, nothing stored (AGT-07)", async () => {
    const owner = await insertTestUser();
    const org = await insertTestOrganization(owner.id, "owner");
    const pomelo = await project(org.id, "Pomelo");
    const maquettes = await board(org.id, pomelo, "Maquettes app");
    const guest = await insertTestUser();
    await addTestMember(org.id, guest.id, "guest");
    const [held] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, guest.id), eq(member.organizationId, org.id)));
    await db.insert(shares).values({
      organizationId: org.id,
      projectId: pomelo,
      boardId: maquettes,
      memberId: held?.id ?? null,
      access: "edit",
    });
    const link = await insertTestAgentLink(guest.id, org.id, { boards: [maquettes] });
    expect((await read(maquettes, link.secret)).status).toBe(200);
    await db.delete(shares).where(eq(shares.boardId, maquettes));
    expect((await read(maquettes, link.secret)).status).toBe(404);
  });
});

describe("a link holding invite shares as its person may (AGT-05)", () => {
  it("changes a share of its scope, the entry naming the agent; out of its scope there is no such share; its own person's share is theirs alone", async () => {
    const owner = await insertTestUser({ name: "Nathaniel" });
    const org = await insertTestOrganization(owner.id, "owner");
    const pomelo = await project(org.id, "Pomelo");
    const maquettes = await board(org.id, pomelo, "Maquettes app");
    const dovetail = await project(org.id, "Dovetail");
    const camille = await insertTestUser({ name: "Camille" });
    await addTestMember(org.id, camille.id, "guest");
    const [held] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.userId, camille.id), eq(member.organizationId, org.id)));
    const [share] = await db
      .insert(shares)
      .values({
        organizationId: org.id,
        projectId: pomelo,
        boardId: maquettes,
        memberId: held?.id ?? null,
        access: "view",
        sharedByUserId: owner.id,
      })
      .returning({ id: shares.id });
    const change = (secret: string, revision: number) =>
      PATCH(
        app,
        `/api/v1/shares/${share?.id}`,
        { access: "comment" },
        withAgent(secret, { headers: { "if-match": `"${revision}"` } }),
      );
    const linked = (userId: string, scope: { projects?: string[]; boards?: string[] }) =>
      insertTestAgentLink(userId, org.id, { ...scope, capabilities: ["invite"] });
    // A link of another project: the share is none it knows.
    const elsewhere = await linked(owner.id, { projects: [dovetail] });
    const hidden = await change(elsewhere.secret, 1);
    expect(hidden.status).toBe(404);
    expectFail(hidden.json, "SHARE_NOT_FOUND");
    // A link of its project: changed, as the owner may, and said the agent's.
    const theirs = await linked(owner.id, { projects: [pomelo] });
    expect((await change(theirs.secret, 1)).status).toBe(200);
    const [entry] = await db
      .select({ kind: auditLog.actorKind, link: auditLog.actorAgentLinkId })
      .from(auditLog)
      .where(eq(auditLog.action, "share.changed"));
    expect(entry).toEqual({ kind: "agent", link: theirs.id });
    // Camille's own agent: the share that lets her in is hers to leave, never its to touch.
    const own = await linked(camille.id, { boards: [maquettes] });
    expect((await change(own.secret, 2)).status).toBe(403);
    const left = await DELETE(app, `/api/v1/shares/${share?.id}`, withAgent(own.secret));
    expect(left.status).toBe(403);
    expectFail(left.json, "FORBIDDEN");
    expect(
      await db
        .select()
        .from(shares)
        .where(eq(shares.id, share?.id ?? "")),
    ).toHaveLength(1);
  });
});

describe("the entry's agent field", () => {
  it("a route without the field refuses a valid bearer 401, whatever the person's role", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { projects: [w.pomelo] });
    // The organization's own page is a person's to read: its entry names no agent.
    const { status, json, raw } = await GET(app, "/api/v1/organization", withAgent(link.secret));
    expect(status).toBe(401);
    expectFail(json, "UNAUTHORIZED");
    expect(raw.headers.get("www-authenticate")).toBe(BEARER);
  });

  it("a never route, the links' own, refuses it 401", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { projects: [w.pomelo] });
    expect((await GET(app, "/api/v1/agent-links", withAgent(link.secret))).status).toBe(401);
  });

  it("a person's own route refuses a bearer 401, a platform admin's 404", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { projects: [w.pomelo] });
    expect((await GET(app, "/api/v1/me", withAgent(link.secret))).status).toBe(401);
    expect((await GET(app, "/api/v1/admin/stats", withAgent(link.secret))).status).toBe(404);
  });

  it("the capability is checked after the person's act: a capability not held answers 403 AGENT_CAPABILITY_MISSING", async () => {
    const w = await world();
    const caller = {
      ...testCaller(w.alice, w.org.id),
      agent: {
        linkId: crypto.randomUUID(),
        name: "Claude Code",
        capabilities: ["comment"],
        scope: null,
      },
    } as unknown as Parameters<typeof agentAllowed>[1];
    const entry = (agent: RouteEntry["agent"]) =>
      ({ status: 204, tenancy: "organization", agent }) as RouteEntry;
    expect(() => agentAllowed(entry("comment"), caller)).not.toThrow();
    expect(() => agentAllowed(entry("read"), caller)).not.toThrow();
    try {
      agentAllowed(entry("write_screens"), caller);
      throw new Error("not refused");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("AGENT_CAPABILITY_MISSING");
    }
    // A person's caller holds every capability its role and access give.
    expect(() => agentAllowed(entry("write_screens"), testCaller(w.alice, w.org.id))).not.toThrow();
  });
});

/** Mulberry32: the same spellings on every run, so a failure replays. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Each spelling of the header, and whether it is the exact form. HTTP strips a value's leading and
 * trailing whitespace before any reader (RFC 9110, 5.5), so a trailing space is the exact form.
 */
function spellings(secret: string, runs: number): { value: string; passes: boolean }[] {
  const random = seeded(0x5eed_0001);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const cased = () =>
    [..."Bearer"].map((c) => (random() < 0.5 ? c.toLowerCase() : c.toUpperCase())).join("");
  const token = secret.slice(3);
  const makers: (() => { value: string; passes: boolean })[] = [
    () => ({ value: `${cased()} ${secret}`, passes: true }),
    () => ({ value: `${cased()} ${secret} `, passes: true }),
    () => ({ value: `${cased()}  ${secret}`, passes: false }),
    () => ({ value: `${cased()}\t${secret}`, passes: false }),
    () => ({ value: `${cased()} ${secret.slice(0, -1)}`, passes: false }),
    () => ({ value: `${cased()} ${secret}${pick(["A", "_", "-", "0"])}`, passes: false }),
    () => ({
      value: `${cased()} cb_${token.slice(0, 20)}${pick(["+", "/", "=", ".", "~"])}${token.slice(21)}`,
      passes: false,
    }),
    () => ({ value: `${cased()} ${secret}, ${cased()} ${secret}`, passes: false }),
    () => ({ value: `${pick(["Basic", "Token", "Digest", "Bearer:"])} ${secret}`, passes: false }),
    () => ({ value: `${cased()} ${token}`, passes: false }),
    () => ({ value: secret, passes: false }),
    () => ({ value: cased(), passes: false }),
    () => ({ value: `${cased()} CB_${token}`, passes: false }),
  ];
  return Array.from({ length: runs }, () => pick(makers)());
}

describe("the header's spellings", () => {
  it("only the exact form passes; every other one answers 401, never the person's session", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    await setTestUser(w.alice, createTestSession(w.alice.id, { activeOrganizationId: w.org.id }));
    const wrong: string[] = [];
    for (const { value, passes } of spellings(link.secret, 80)) {
      // A spelling that fails is sent beside the person's session, which must not answer it.
      const options = passes
        ? { headers: { authorization: value } }
        : withAuth({ headers: { authorization: value } });
      const { status } = await GET(app, `/api/v1/boards/${w.maquettes}`, options);
      if (status !== (passes ? 200 : 401))
        wrong.push(`${JSON.stringify(value)} answered ${status}`);
    }
    expect(wrong).toEqual([]);
  });

  it("an empty Authorization header is the door's too: 401", async () => {
    const w = await world();
    await setTestUser(w.alice, createTestSession(w.alice.id, { activeOrganizationId: w.org.id }));
    const { status } = await GET(
      app,
      `/api/v1/boards/${w.maquettes}`,
      withAuth({ headers: { authorization: "" } }),
    );
    expect(status).toBe(401);
  });
});

describe("a secret elsewhere than the header", () => {
  it("in the query, a cookie or X-Api-Key, is read nowhere: 401", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    const path = `/api/v1/boards/${w.maquettes}`;
    expect((await GET(app, path, { query: { access_token: link.secret } })).status).toBe(401);
    expect((await GET(app, path, { headers: { cookie: `token=${link.secret}` } })).status).toBe(
      401,
    );
    expect((await GET(app, path, { headers: { "x-api-key": link.secret } })).status).toBe(401);
  });
});

describe("under the real Better Auth", () => {
  beforeEach(() => useRealAuth());

  it("a session token as a bearer is not the strict form: 401", async () => {
    const { userId } = await signUpWithOrganization(app, "alice@example.com", "Pomelo");
    const [held] = await db
      .select({ token: session.token })
      .from(session)
      .where(eq(session.userId, userId));
    const { status } = await GET(app, "/api/v1/me", {
      headers: { authorization: `Bearer ${held?.token}` },
    });
    expect(status).toBe(401);
  });

  it("a bearer and a session cookie together: 401, one identity per call", async () => {
    const { client, organizationId, userId } = await signUpWithOrganization(
      app,
      "alice@example.com",
      "Pomelo",
    );
    const pomelo = await project(organizationId, "Pomelo");
    const maquettes = await board(organizationId, pomelo, "Maquettes app");
    const link = await insertTestAgentLink(userId, organizationId, { boards: [maquettes] });
    expect((await client.call(`/api/v1/boards/${maquettes}`)).status).toBe(200);
    const both = await client.call(`/api/v1/boards/${maquettes}`, undefined, {
      authorization: `Bearer ${link.secret}`,
    });
    expect(both.status).toBe(401);
  });
});

describe("the tests' auth mock", () => {
  it("a test's session and a link run in one suite, each its own identity", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    await setTestUser(w.alice, createTestSession(w.alice.id, { activeOrganizationId: w.org.id }));
    expect((await GET(app, `/api/v1/boards/${w.site}`, withAuth())).status).toBe(200);
    expect((await read(w.site, link.secret)).status).toBe(404);
    expect((await read(w.maquettes, link.secret)).status).toBe(200);
  });
});

describe("a fork without agents", () => {
  let filled: ReturnType<typeof AGENT_DOOR.get> | null = null;
  afterEach(() => {
    if (filled) AGENT_DOOR.set(filled);
    filled = null;
  });

  it("the refusing door registerModuleHooks() sets answers every bearer 401", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    filled = AGENT_DOOR.get();
    AGENT_DOOR.set(refusingDoor);
    const { status, json } = await read(w.maquettes, link.secret);
    expect(status).toBe(401);
    expectFail(json, "UNAUTHORIZED");
  });
});

describe("a bearer's read", () => {
  it("spends no write budget", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { boards: [w.maquettes] });
    expect((await read(w.maquettes, link.secret)).status).toBe(200);
    expect(await db.select().from(throttleBucket)).toEqual([]);
  });
});

describe("a bearer's write", () => {
  it("refused by the entry's field spends no budget and no person's", async () => {
    const w = await world();
    const link = await insertTestAgentLink(w.alice.id, w.org.id, { projects: [w.pomelo] });
    // Restoring from the archives is a person's, never an agent's.
    const { status } = await POST(
      app,
      `/api/v1/archives/${crypto.randomUUID()}/restore`,
      {},
      withAgent(link.secret),
    );
    expect(status).toBe(401);
    expect(await db.select().from(throttleBucket)).toEqual([]);
  });
});
